/**
 * WebAuthn / Passkey 注册与登录
 */

import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { one, oneOrNull, query } from '../db/pool.mjs';
import { findUserByUsername } from './auth-users.mjs';

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const challenges = new Map();

function purgeChallenges() {
  const now = Date.now();
  for (const [k, v] of challenges) {
    if (v.expires < now) challenges.delete(k);
  }
}

function storeChallenge(challenge, value) {
  purgeChallenges();
  challenges.set(challenge, { ...value, expires: Date.now() + CHALLENGE_TTL_MS });
}

function takeChallenge(challenge) {
  purgeChallenges();
  const item = challenges.get(challenge);
  if (!item) return null;
  challenges.delete(challenge);
  if (item.expires < Date.now()) return null;
  return item;
}

function rpConfig(req) {
  const origins = (process.env.WEBAUTHN_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const proto = (req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  const origin = origins[0] || `${proto}://${host}`;
  const rpID = process.env.WEBAUTHN_RP_ID?.trim() || host.split(':')[0];
  return {
    rpName: process.env.WEBAUTHN_RP_NAME?.trim() || 'LeadsHunter',
    rpID,
    origin,
    origins: origins.length ? origins : [origin],
  };
}

async function listCredentialsForUser(userId) {
  return query(
    `select credential_id, public_key, counter from webauthn_credentials where user_id = $1`,
    [userId],
  );
}

async function listAllCredentials() {
  return query(
    `select c.credential_id, c.public_key, c.counter
     from webauthn_credentials c
     join app_users u on u.id = c.user_id
     where u.is_active = true`,
  );
}

export async function getPasskeyRegistrationOptions(req, user) {
  const { rpName, rpID, origins } = rpConfig(req);
  const existing = await listCredentialsForUser(user.user_id);
  const options = await generateRegistrationOptions({
    rpName,
    rpID,
    userName: user.username,
    userDisplayName: user.display_name || user.username,
    userID: new TextEncoder().encode(user.user_id),
    attestationType: 'none',
    excludeCredentials: existing.map((c) => ({
      id: c.credential_id,
      transports: ['internal', 'hybrid', 'usb', 'ble', 'nfc'],
    })),
  });
  storeChallenge(options.challenge, { type: 'reg', userId: user.user_id, origins });
  return options;
}

export async function verifyPasskeyRegistration(req, user, body, deviceName) {
  const { rpID, origins } = rpConfig(req);
  const expectedChallenge = body.response?.clientDataJSON
    ? JSON.parse(Buffer.from(body.response.clientDataJSON, 'base64url').toString('utf8')).challenge
    : null;
  const saved = expectedChallenge ? takeChallenge(expectedChallenge) : null;
  if (!saved || saved.type !== 'reg' || saved.userId !== user.user_id) {
    throw new Error('注册挑战已过期，请重试');
  }

  const verification = await verifyRegistrationResponse({
    response: body,
    expectedChallenge,
    expectedOrigin: saved.origins || origins,
    expectedRPID: rpID,
    requireUserVerification: true,
  });
  if (!verification.verified || !verification.registrationInfo) {
    throw new Error('Passkey 注册验证失败');
  }

  const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
  await one(
    `insert into webauthn_credentials (user_id, credential_id, public_key, counter, device_name)
     values ($1, $2, $3, $4, $5)
     returning id`,
    [
      user.user_id,
      credential.id,
      Buffer.from(credential.publicKey),
      credential.counter,
      deviceName?.trim() || credentialDeviceType || 'Passkey',
    ],
  );
  return { backed_up: credentialBackedUp };
}

export async function getPasskeyLoginOptions(req, username) {
  const { rpID, origins } = rpConfig(req);
  let allowCredentials;
  let userId;

  if (username) {
    const user = await findUserByUsername(username);
    if (!user) throw new Error('用户不存在或未配置 Passkey');
    const creds = await listCredentialsForUser(user.id);
    if (!creds.length) throw new Error('该用户未注册 Passkey');
    userId = user.id;
    allowCredentials = creds.map((c) => ({
      id: c.credential_id,
      transports: ['internal', 'hybrid', 'usb', 'ble', 'nfc'],
    }));
  } else {
    const all = await listAllCredentials();
    if (!all.length) throw new Error('尚未注册任何 Passkey');
    allowCredentials = all.map((c) => ({
      id: c.credential_id,
      transports: ['internal', 'hybrid', 'usb', 'ble', 'nfc'],
    }));
  }

  const options = await generateAuthenticationOptions({
    rpID,
    allowCredentials,
    userVerification: 'preferred',
  });
  storeChallenge(options.challenge, {
    type: 'login',
    userId: userId || null,
    origins,
  });
  return options;
}

export async function verifyPasskeyLogin(req, body) {
  const { rpID, origins } = rpConfig(req);
  const clientData = JSON.parse(Buffer.from(body.response.clientDataJSON, 'base64url').toString('utf8'));
  const saved = takeChallenge(clientData.challenge);
  if (!saved || saved.type !== 'login') throw new Error('登录挑战已过期，请重试');

  const row = await oneOrNull(
    `select c.*, u.id as uid, u.username, u.display_name, u.role, u.is_active
     from webauthn_credentials c
     join app_users u on u.id = c.user_id
     where c.credential_id = $1`,
    [body.id],
  );
  if (!row?.is_active) throw new Error('Passkey 无效');
  if (saved.userId && saved.userId !== row.uid) throw new Error('Passkey 与用户不匹配');

  const verification = await verifyAuthenticationResponse({
    response: body,
    expectedChallenge: clientData.challenge,
    expectedOrigin: saved.origins || origins,
    expectedRPID: rpID,
    credential: {
      id: row.credential_id,
      publicKey: row.public_key,
      counter: Number(row.counter),
    },
    requireUserVerification: true,
  });
  if (!verification.verified) throw new Error('Passkey 验证失败');

  await query(
    `update webauthn_credentials set counter = $1 where credential_id = $2`,
    [verification.authenticationInfo.newCounter, row.credential_id],
  );

  return {
    id: row.uid,
    username: row.username,
    display_name: row.display_name || row.username,
    role: row.role,
  };
}

export async function listUserPasskeys(userId) {
  return query(
    `select id, device_name, created_at from webauthn_credentials where user_id = $1 order by created_at desc`,
    [userId],
  );
}
