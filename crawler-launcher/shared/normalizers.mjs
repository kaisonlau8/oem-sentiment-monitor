/**
 * 账号规范化函数（复用自 tikhub_importer）
 * 将不同平台、不同端点的账号数据映射为统一结构
 */

import { s, n, bool, firstUrl, formatIpLocation } from './utils.mjs';

export function normalizeDouyinAccount(user) {
  if (!user) return null;
  const platformAccountId = s(user.sec_uid || user.user_id || user.uid || user.id_str || user.id);
  if (!platformAccountId) return null;
  return {
    platform: 'douyin',
    platformAccountId,
    alternatePlatformId: s(user.uid || user.id_str || user.id),
    handle: s(user.unique_id || user.short_id || user.display_id),
    nickname: user.nickname || user.nick_name || null,
    avatarUrl: firstUrl(user.avatar_thumb || user.avatar_medium || user.avatar_larger || user.avatar_300x300 || user.avatar_168x168) || user.avatar_url || null,
    bio: user.signature || null,
    city: user.city || user.location_city || null,
    province: user.province || null,
    ipLocation: formatIpLocation(user.ip_location) || null,
    verified: bool(user.verified ?? user.is_verified ?? user.enterprise_verify_reason),
    verificationText: user.enterprise_verify_reason || user.custom_verify || user.authentication_info?.enterprise_verify_reason || null,
    followerCount: n(user.follower_count ?? user.fans_cnt ?? user.follow_info?.follower_count),
    followingCount: n(user.following_count ?? user.follow_info?.following_count),
    contentCount: n(user.aweme_count ?? user.publish_cnt),
    totalLikedCount: n(user.total_favorited ?? user.like_cnt),
    profileUrl: null,
    rawProfile: user,
  };
}

export function normalizeDouyinSearchAccount(user) {
  if (!user) return null;
  return normalizeDouyinAccount({
    ...user,
    sec_uid: user.user_id,
    nickname: user.nick_name,
    follower_count: user.fans_cnt,
    total_favorited: user.like_cnt,
    aweme_count: user.publish_cnt,
  });
}

/** 竞品 pipeline 评论条目 → TikHub user 形字段（兼容旧数据仅 sec_uid+nickname） */
export function douyinUserFromPipelineComment(comment) {
  if (!comment) return null;
  if (comment.user && typeof comment.user === 'object') {
    return comment.user;
  }
  const secUid = comment.user_sec_uid || comment.sec_uid;
  if (!secUid) return null;
  return {
    sec_uid: secUid,
    nickname: comment.commenter_nickname || comment.nickname,
    unique_id: comment.user_unique_id || comment.unique_id,
    short_id: comment.user_short_id || comment.short_id,
    uid: comment.user_uid || comment.uid,
  };
}

export function normalizeXhsAccount(user) {
  if (!user) return null;
  const platformAccountId = s(user.userid || user.user_id || user.id);
  if (!platformAccountId) return null;
  const xhsProfileFromId = /^[0-9a-f]{20,32}$/i.test(platformAccountId)
    ? `https://www.xiaohongshu.com/user/profile/${platformAccountId}`
    : null;
  return {
    platform: 'xiaohongshu',
    platformAccountId,
    alternatePlatformId: s(user.id),
    handle: s(user.red_id),
    nickname: user.nickname || null,
    avatarUrl: user.images || user.image || user.imageb || null,
    bio: user.desc || null,
    city: user.location || null,
    province: null,
    ipLocation: formatIpLocation(user.ip_location) || null,
    verified: bool(user.red_official_verified || user.show_red_official_verify_icon),
    verificationText: user.red_official_full_name || user.red_official_verify_content || null,
    followerCount: n(user.fans),
    followingCount: n(user.follows),
    contentCount: n(user.note_num_stat?.total),
    totalLikedCount: n(user.interactions),
    profileUrl: user.share_link || xhsProfileFromId,
    rawProfile: user,
  };
}
