/**
 * 从飞书多维表格同步竞品与关键词配置
 */

import { one, oneOrNull } from '../db/pool.mjs';
import { getFeishuConfig } from './settings-store.mjs';
import {
  FeishuBitableClient,
  parseBitableUrl,
  textField,
  personField,
  linkRecordIds,
  mapPlatform,
} from '../../shared/feishu-bitable.mjs';

async function createClient() {
  const config = await getFeishuConfig();
  const { app_id, app_secret } = config;
  if (!app_id || !app_secret) {
    throw new Error('请先在系统设置中配置飞书 App ID 和 App Secret');
  }
  const appToken = config.app_token || parseBitableUrl(config.bitable_url);
  if (!appToken) {
    throw new Error('请先在系统设置中配置多维表格链接');
  }
  return { client: new FeishuBitableClient(app_id, app_secret), appToken, config };
}

function buildGroupMetaMap(records, nameFieldName, idFieldName) {
  const map = new Map();
  for (const rec of records) {
    map.set(rec.record_id, {
      name: textField(rec.fields, nameFieldName),
      id: textField(rec.fields, idFieldName),
    });
  }
  return map;
}

function resolveLinkedGroup(fields, linkField, groupMap) {
  const ids = linkRecordIds(fields, linkField);
  if (ids.length === 0) return { name: null, id: null };
  const meta = groupMap.get(ids[0]);
  if (!meta) return { name: null, id: null };
  return {
    name: meta.name || meta.id || null,
    id: meta.id || meta.name || null,
  };
}

export async function testFeishuConnection() {
  const { client, appToken } = await createClient();
  return client.testConnection(appToken);
}

export async function syncCompetitorsFromFeishu() {
  const { client, appToken } = await createClient();
  const tables = await client.listTables(appToken);
  const tableIds = client.resolveTableIds(tables);

  if (!tableIds.competitorAccounts) {
    throw new Error('多维表格中未找到「竞品账号」数据表');
  }

  const groupRecords = tableIds.competitorGroups
    ? await client.listRecords(appToken, tableIds.competitorGroups)
    : [];
  const groupMap = buildGroupMetaMap(groupRecords, '竞品组名称', '竞品组ID');

  const accountRecords = await client.listRecords(appToken, tableIds.competitorAccounts);
  const results = { synced: 0, skipped: 0, errors: [] };

  for (const rec of accountRecords) {
    const platform = mapPlatform(textField(rec.fields, '竞品平台'));
    const accountId = textField(rec.fields, '竞品账号ID');
    if (!platform || !accountId) {
      results.skipped++;
      continue;
    }

    const nickname = textField(rec.fields, '昵称');
    const group = resolveLinkedGroup(rec.fields, '竞品组', groupMap);
    const createdBy = personField(rec.fields, '创建人');
    const profileUrl = textField(rec.fields, '个人主页链接');
    const notes = profileUrl ? `主页: ${profileUrl}` : null;

    try {
      await one(
        `insert into competitors (platform, platform_account_id, nickname, group_name, group_id, created_by, notes)
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (platform, platform_account_id) do update set
           nickname = coalesce(excluded.nickname, competitors.nickname),
           group_name = coalesce(excluded.group_name, competitors.group_name),
           group_id = coalesce(excluded.group_id, competitors.group_id),
           created_by = coalesce(excluded.created_by, competitors.created_by),
           notes = coalesce(excluded.notes, competitors.notes)
         returning id`,
        [platform, accountId, nickname, group.name, group.id, createdBy, notes],
      );
      results.synced++;
    } catch (e) {
      results.errors.push({ account_id: accountId, error: e.message });
    }
  }

  return results;
}

export async function syncKeywordsFromFeishu() {
  const { client, appToken } = await createClient();
  const tables = await client.listTables(appToken);
  const tableIds = client.resolveTableIds(tables);

  if (!tableIds.keywords) {
    throw new Error('多维表格中未找到「关键词」数据表');
  }

  const groupRecords = tableIds.keywordGroups
    ? await client.listRecords(appToken, tableIds.keywordGroups)
    : [];
  const groupMap = buildGroupMetaMap(groupRecords, '关键词组名称', '关键词组ID');

  const keywordRecords = await client.listRecords(appToken, tableIds.keywords);
  const results = { synced: 0, skipped: 0, errors: [] };

  for (const rec of keywordRecords) {
    const keyword = textField(rec.fields, '搜索关键词');
    if (!keyword) {
      results.skipped++;
      continue;
    }

    const platform = mapPlatform(textField(rec.fields, '搜索平台'));
    const group = resolveLinkedGroup(rec.fields, '关键词组', groupMap);
    const createdBy = personField(rec.fields, '创建人');

    try {
      const existing = await oneOrNull(
        `select id from keywords where keyword = $1 and coalesce(group_name, '') = coalesce($2, '')`,
        [keyword, group.name],
      );
      if (existing) {
        await one(
          `update keywords set platform = coalesce($1, platform),
           group_id = coalesce($2, group_id),
           created_by = coalesce($3, created_by),
           notes = coalesce($4, notes)
           where id = $5 returning id`,
          [platform, group.id, createdBy, '来源: 飞书多维表格', existing.id],
        );
      } else {
        await one(
          `insert into keywords (keyword, group_name, group_id, created_by, platform, notes)
           values ($1, $2, $3, $4, $5, $6) returning id`,
          [keyword, group.name, group.id, createdBy, platform, '来源: 飞书多维表格'],
        );
      }
      results.synced++;
    } catch (e) {
      results.errors.push({ keyword, error: e.message });
    }
  }

  return results;
}

export async function syncAllFromFeishu({ refreshComments = false } = {}) {
  const competitors = await syncCompetitorsFromFeishu();
  const keywords = await syncKeywordsFromFeishu();
  const { refreshAllCommentsToFeishu, syncPendingCommentsToFeishu } = await import(
    './feishu-comments-sync.mjs'
  );
  const comments = refreshComments
    ? await refreshAllCommentsToFeishu()
    : await syncPendingCommentsToFeishu();
  return { competitors, keywords, comments };
}
