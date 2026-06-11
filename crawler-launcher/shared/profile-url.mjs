/**
 * 从评论关联账号解析个人主页 URL（与 data.mjs 评论列表逻辑一致）
 */

export const PROFILE_URL_SQL = `
  coalesce(
    a.profile_url,
    case when coalesce(
      nullif(substring(a.profile_url from '/user/profile/([^?]+)'), ''),
      case when a.alternate_platform_id ~ '^[0-9a-f]{24}$' then a.alternate_platform_id end,
      case when a.platform_account_id ~ '^[0-9a-f]{24}$' then a.platform_account_id end
    ) is not null then
      'https://www.xiaohongshu.com/user/profile/' || coalesce(
        nullif(substring(a.profile_url from '/user/profile/([^?]+)'), ''),
        a.alternate_platform_id,
        a.platform_account_id
      )
    end,
    case when c.platform = 'douyin' and a.platform_account_id is not null then
      'https://www.douyin.com/user/' || a.platform_account_id
    end
  )
`;
