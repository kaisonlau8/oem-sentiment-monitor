/**
 * 从评论关联账号解析个人主页 URL（与 data.mjs 评论列表逻辑一致）
 *
 * 小红书：仅信任 user_info/share_link 写入的 profile_url，或 alternate_platform_id（24 位 canonical id）。
 * 评论 API 的 userid（常 29 位）不能拼 /user/profile/，否则会 404。
 */

/** user_info API / share_link 中的 canonical user_id（24 位 hex） */
export const XHS_CANONICAL_USER_ID_REGEX = '^[0-9a-f]{24}$';

export const PROFILE_URL_SQL = `
  coalesce(
    nullif(trim(a.profile_url), ''),
    case when a.alternate_platform_id ~ '${XHS_CANONICAL_USER_ID_REGEX}' then
      'https://www.xiaohongshu.com/user/profile/' || a.alternate_platform_id
    end,
    case when c.platform = 'douyin' and a.platform_account_id is not null then
      'https://www.douyin.com/user/' || a.platform_account_id
    end
  )
`;
