/**
 * 解析器（17 种 JSON 类型 → 规范化数据结构）
 * 复用自 tikhub_importer，适配 API 直通模式
 */

import { get, s, n, bool, toTs, truncateTitle, buildXhsNoteUrl, firstUrl, firstNestedStreamUrl, parseJsonString, pickSearchContext, xhsNoteMetrics, normalizePlatform } from './utils.mjs';
import { normalizeDouyinAccount, normalizeDouyinSearchAccount, normalizeXhsAccount, douyinUserFromPipelineComment } from './normalizers.mjs';
import {
  maybeUpsertAccount, upsertContent, upsertComment, upsertTopic, upsertContentTopic,
  upsertMediaAsset, upsertRawItem, markRawNormalized, getOrCreateContentPlaceholder,
  upsertSearchQuery, upsertPipelineBatch, ensureLlmJobs, recordImportError, getAccountId,
} from './upserts.mjs';

// ============================================================
// 抖音解析器
// ============================================================

export async function parseDouyinVideoSearch(client, ctx, json, counters, llmOpts) {
  const items = json.body?.data?.business_data ?? [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const aweme = get(item, ['data', 'aweme_info']) || item;
    if (!aweme?.aweme_id) continue;
    await upsertDouyinAweme(client, ctx, aweme, i, true, counters, llmOpts);
  }
}

export async function parseDouyinUserPosts(client, ctx, json, counters, llmOpts) {
  const awemeList = json.body?.data?.aweme_list ?? [];
  for (let i = 0; i < awemeList.length; i++) {
    const aweme = awemeList[i];
    if (!aweme?.aweme_id) continue;
    await upsertDouyinAweme(client, ctx, aweme, i, false, counters, llmOpts);
  }
}

async function upsertDouyinAweme(client, ctx, aweme, index, fromSearch, counters, llmOpts) {
  const account = normalizeDouyinAccount(aweme.author);
  const accountId = await maybeUpsertAccount(client, account, counters);

  const rawItemId = await upsertRawItem(client, ctx, {
    platform: 'douyin', itemType: 'video', externalId: s(aweme.aweme_id),
    authorExternalId: account?.platformAccountId, contentText: aweme.desc,
    publishedAt: toTs(aweme.create_time), raw: aweme,
  }, counters);

  const contentId = await upsertContent(client, {
    platform: 'douyin', platformContentId: s(aweme.aweme_id), contentType: 'video',
    authorAccountId: accountId, title: truncateTitle(aweme.desc), body: aweme.desc,
    canonicalUrl: `https://www.douyin.com/video/${aweme.aweme_id}`,
    publishedAt: toTs(aweme.create_time), city: aweme.city,
    metrics: { comment_count: n(aweme.statistics?.comment_count), digg_count: n(aweme.statistics?.digg_count), share_count: n(aweme.statistics?.share_count), collect_count: n(aweme.statistics?.collect_count), play_count: n(aweme.statistics?.play_count) },
    sourceKeyword: fromSearch ? ctx.keyword : null, rawItemId, rawLatest: aweme,
  }, counters);

  await markRawNormalized(client, rawItemId, 'contents', contentId);
  await upsertDouyinTopics(client, contentId, aweme.text_extra || [], counters);
  await upsertDouyinMedia(client, contentId, aweme, counters);

  if (fromSearch) {
    await upsertSearchQuery(client, ctx, 'video', 'contents', contentId, index, pickSearchContext(aweme), counters);
  }
  await ensureLlmJobs(client, 'contents', contentId, ['content_summary'], llmOpts, counters);
}

export async function parseDouyinLives(client, ctx, json, counters, llmOpts) {
  const groups = json.body?.data?.data ?? [];
  for (const group of groups) {
    // lives 可能是单个对象或数组，统一成数组处理
    const livesArr = Array.isArray(group.lives) ? group.lives : (group.lives ? [group.lives] : []);
    for (const live of livesArr) {
      const rawdata = parseJsonString(live.rawdata);
      const roomId = s(live.room_id_str || live.author?.room_id_str || rawdata?.id_str || live.aweme_id);
      if (!roomId) continue;

      const account = normalizeDouyinAccount(live.author);
      const accountId = await maybeUpsertAccount(client, account, counters);

      const rawItemId = await upsertRawItem(client, ctx, {
        platform: 'douyin', itemType: 'live_room', externalId: roomId,
        authorExternalId: account?.platformAccountId, contentText: rawdata?.title,
        publishedAt: rawdata ? toTs(rawdata.create_time) : null, raw: live,
      }, counters);

      const metrics = rawdata ? { user_count: n(rawdata.user_count), total_user: n(rawdata.stats?.total_user) } : {};
      const contentId = await upsertContent(client, {
        platform: 'douyin', platformContentId: roomId, contentType: 'live_room',
        authorAccountId: accountId, title: truncateTitle(rawdata?.title), body: rawdata?.title,
        publishedAt: rawdata ? toTs(rawdata.create_time) : null, metrics, sourceKeyword: ctx.keyword,
        rawItemId, rawLatest: live,
      }, counters);

      await markRawNormalized(client, rawItemId, 'contents', contentId);
      if (rawdata?.stream_url) await upsertLiveMedia(client, contentId, rawdata, counters);
      await ensureLlmJobs(client, 'contents', contentId, ['content_summary'], llmOpts, counters);
    }
  }
}

export async function parseDouyinComments(client, ctx, json, counters, llmOpts) {
  const comments = json.body?.data?.comments ?? [];
  const parentAwemeId = s(json.aweme_id || ctx.parentExternalId);
  const contentId = await getOrCreateContentPlaceholder(client, 'douyin', parentAwemeId, 'video', counters);

  for (const comment of comments) {
    await upsertDouyinComment(client, ctx, comment, contentId, parentAwemeId, 'comment', counters, llmOpts);
    for (const reply of (comment.reply_comment || [])) {
      await upsertDouyinComment(client, ctx, reply, contentId, parentAwemeId, 'reply', counters, llmOpts, comment.cid);
    }
  }
}

async function upsertDouyinComment(client, ctx, comment, contentId, parentAwemeId, commentType, counters, llmOpts, parentCommentCid) {
  const account = normalizeDouyinAccount(comment.user);
  const accountId = await maybeUpsertAccount(client, account, counters);
  const parentCommentId = parentCommentCid ? await getCommentIdFromCid(client, 'douyin', parentCommentCid) : null;

  const rawItemId = await upsertRawItem(client, ctx, {
    platform: 'douyin', itemType: 'comment', externalId: s(comment.cid),
    parentExternalId: parentAwemeId, authorExternalId: account?.platformAccountId,
    contentText: comment.text, publishedAt: toTs(comment.create_time), raw: comment,
  }, counters);

  const commentId = await upsertComment(client, {
    platform: 'douyin', platformCommentId: s(comment.cid), contentId, parentCommentId,
    authorAccountId: accountId, commentType, body: comment.text || '',
    likeCount: n(comment.digg_count), replyCount: n(comment.reply_comment_total),
    publishedAt: toTs(comment.create_time), rawItemId, rawLatest: comment,
  }, counters, ctx);

  await markRawNormalized(client, rawItemId, 'comments', commentId);
  await ensureLlmJobs(client, 'comments', commentId, ['comment_intent'], llmOpts, counters);
}

export async function parseDouyinUserProfile(client, ctx, json, counters, llmOpts) {
  const user = json.body?.data?.user;
  if (!user) return;
  const account = normalizeDouyinAccount(user);
  const accountId = await maybeUpsertAccount(client, account, counters);

  const rawItemId = await upsertRawItem(client, ctx, {
    platform: 'douyin', itemType: 'account.profile', externalId: account?.platformAccountId,
    contentText: user.signature, raw: user,
  }, counters);

  await markRawNormalized(client, rawItemId, 'accounts', accountId);
  await ensureLlmJobs(client, 'accounts', accountId, ['account_profile'], llmOpts, counters);
}

export async function parseDouyinUserSearch(client, ctx, json, counters, llmOpts) {
  const userList = json.body?.data?.data?.user_list ?? [];
  for (let i = 0; i < userList.length; i++) {
    const item = userList[i];
    const account = normalizeDouyinSearchAccount(item);
    const accountId = await maybeUpsertAccount(client, account, counters);

    const rawItemId = await upsertRawItem(client, ctx, {
      platform: 'douyin', itemType: 'account.search', externalId: account?.platformAccountId,
      raw: item,
    }, counters);

    await markRawNormalized(client, rawItemId, 'accounts', accountId);
    await upsertSearchQuery(client, ctx, 'user', 'accounts', accountId, i, pickSearchContext(item), counters);
    await ensureLlmJobs(client, 'accounts', accountId, ['account_profile'], llmOpts, counters);
  }
}

export async function parseDouyinChallenges(client, ctx, json, counters, llmOpts) {
  const items = json.body?.data?.business_data ?? [];
  for (let i = 0; i < items.length; i++) {
    const info = get(items[i], ['data', 'challenge_info']);
    if (!info?.cid) continue;
    const topicId = await upsertTopic(client, {
      platform: 'douyin', platformTopicId: s(info.cid), topicType: 'challenge',
      name: info.cha_name, description: info.desc,
      canonicalUrl: info.share_info?.share_url, metrics: { view_count: n(info.view_count), user_count: n(info.user_count) }, raw: info,
    }, counters);
    await upsertSearchQuery(client, ctx, 'topic', 'topics', topicId, i, pickSearchContext(items[i]), counters);
    await ensureLlmJobs(client, 'topics', topicId, ['topic_relevance'], llmOpts, counters);
  }
}

// ============================================================
// 小红书解析器
// ============================================================

export async function parseXhsSearchNotes(client, ctx, json, counters, llmOpts) {
  const items = json.body?.data?.data?.items ?? [];
  for (let i = 0; i < items.length; i++) {
    const note = items[i]?.note;
    if (!note?.id) continue;
    await upsertXhsNote(client, ctx, note, i, true, counters, llmOpts);
  }
}

export async function parseXhsNoteDetail(client, ctx, json, counters, llmOpts) {
  const data = json.body?.data?.data;
  if (!data) return;
  const note = data.detail?.note || data.detail?.note_info || data.detail || data.note || data;
  if (!note?.id) return;
  await upsertXhsNote(client, ctx, note, 0, false, counters, llmOpts);
}

export async function parseXhsUserPostedNotes(client, ctx, json, counters, llmOpts) {
  const notes = json.body?.data?.data?.notes ?? [];
  for (let i = 0; i < notes.length; i++) {
    const note = notes[i];
    if (!note?.id) continue;
    await upsertXhsNote(client, ctx, note, i, false, counters, llmOpts);
  }
}

async function upsertXhsNote(client, ctx, note, index, fromSearch, counters, llmOpts) {
  const account = normalizeXhsAccount(note.user);
  const accountId = await maybeUpsertAccount(client, account, counters);

  const contentType = (note.type === 'video' || note.video_info_v2) ? 'video_note' : 'note';
  const rawItemId = await upsertRawItem(client, ctx, {
    platform: 'xiaohongshu', itemType: 'note', externalId: s(note.id),
    authorExternalId: account?.platformAccountId, contentText: note.desc || note.title,
    publishedAt: toTs(note.timestamp || note.create_time || note.time), raw: note,
  }, counters);

  const contentId = await upsertContent(client, {
    platform: 'xiaohongshu', platformContentId: s(note.id), contentType,
    authorAccountId: accountId, title: truncateTitle(note.title || note.display_title || note.desc),
    body: note.desc, canonicalUrl: buildXhsNoteUrl(note.id, note.xsec_token),
    publishedAt: toTs(note.timestamp || note.create_time || note.time),
    city: note.ip_location, metrics: xhsNoteMetrics(note),
    sourceKeyword: fromSearch ? ctx.keyword : null,
    xsecToken: note.xsec_token, rawItemId, rawLatest: note,
  }, counters);

  await markRawNormalized(client, rawItemId, 'contents', contentId);
  await upsertXhsMedia(client, contentId, note, counters);
  if (fromSearch) {
    await upsertSearchQuery(client, ctx, 'note', 'contents', contentId, index, pickSearchContext(note), counters);
  }
  await ensureLlmJobs(client, 'contents', contentId, ['content_summary'], llmOpts, counters);
}

export async function parseXhsComments(client, ctx, json, counters, llmOpts) {
  const comments = json.body?.data?.data?.comments ?? [];
  const parentNoteId = s(json.note_id || ctx.parentExternalId);
  const contentId = await getOrCreateContentPlaceholder(client, 'xiaohongshu', parentNoteId, 'note', counters);

  for (const comment of comments) {
    const account = normalizeXhsAccount(comment.user);
    const accountId = await maybeUpsertAccount(client, account, counters);

    const rawItemId = await upsertRawItem(client, ctx, {
      platform: 'xiaohongshu', itemType: 'comment', externalId: s(comment.id),
      parentExternalId: parentNoteId, authorExternalId: account?.platformAccountId,
      contentText: comment.content, publishedAt: toTs(comment.time), raw: comment,
    }, counters);

    const commentId = await upsertComment(client, {
      platform: 'xiaohongshu', platformCommentId: s(comment.id), contentId,
      authorAccountId: accountId, commentType: 'comment', body: comment.content || '',
      likeCount: n(comment.like_count), replyCount: n(comment.sub_comment_count),
      publishedAt: toTs(comment.time), rawItemId, rawLatest: comment,
    }, counters, ctx);

    await markRawNormalized(client, rawItemId, 'comments', commentId);
    await ensureLlmJobs(client, 'comments', commentId, ['comment_intent'], llmOpts, counters);

    for (const sub of (comment.sub_comments || [])) {
      const subAccount = normalizeXhsAccount(sub.user);
      const subAccountId = await maybeUpsertAccount(client, subAccount, counters);
      const subRawItemId = await upsertRawItem(client, ctx, {
        platform: 'xiaohongshu', itemType: 'reply', externalId: s(sub.id),
        parentExternalId: s(comment.id), authorExternalId: subAccount?.platformAccountId,
        contentText: sub.content, publishedAt: toTs(sub.time), raw: sub,
      }, counters);

      const subCommentId = await upsertComment(client, {
        platform: 'xiaohongshu', platformCommentId: s(sub.id), contentId,
        parentCommentId: commentId, authorAccountId: subAccountId, commentType: 'reply',
        body: sub.content || '', likeCount: n(sub.like_count),
        publishedAt: toTs(sub.time), rawItemId: subRawItemId, rawLatest: sub,
      }, counters, ctx);

      await markRawNormalized(client, subRawItemId, 'comments', subCommentId);
    }
  }
}

export async function parseXhsUserInfo(client, ctx, json, counters, llmOpts) {
  const user = json.body?.data?.data;
  if (!user) return;
  const account = normalizeXhsAccount(user);
  const accountId = await maybeUpsertAccount(client, account, counters);

  const rawItemId = await upsertRawItem(client, ctx, {
    platform: 'xiaohongshu', itemType: 'account.profile', externalId: account?.platformAccountId,
    contentText: user.desc, raw: user,
  }, counters);

  await markRawNormalized(client, rawItemId, 'accounts', accountId);
  await ensureLlmJobs(client, 'accounts', accountId, ['account_profile'], llmOpts, counters);
}

// ============================================================
// 竞品管线解析器
// ============================================================

export async function parseCompetitorPipeline(client, ctx, json, platform, counters, llmOpts) {
  const normalizedPlatform = normalizePlatform(platform);
  const profile = json.competitor_profile || json.simulation_meta;
  const competitorAccountId = profile
    ? await getAccountId(client, normalizedPlatform, s(profile.sec_uid || profile.competitor_sec_uid || profile.competitor_user_id || profile.userid))
    : null;
  await upsertPipelineBatch(client, ctx, normalizedPlatform, competitorAccountId, json, counters);

  const posts = json.scanned_posts || json.scanned_notes || [];
  for (let i = 0; i < posts.length; i++) {
    const post = posts[i];
    if (normalizedPlatform === 'douyin') {
      const awemeId = s(post.aweme_id || post.post_id);
      if (!awemeId) continue;
      await upsertDouyinAweme(client, ctx, post, i, false, counters, llmOpts);
    } else {
      const noteId = s(post.id || post.note_id);
      if (!noteId) continue;
      await upsertXhsNote(client, ctx, post, i, false, counters, llmOpts);
    }
  }

  const allComments = json.all_comments_sample || [];
  for (const comment of allComments) {
    const parentId = s(comment.parent_post_id || comment.parent_note_id || comment.aweme_id || comment.note_id);
    if (!parentId) continue;

    if (normalizedPlatform === 'douyin') {
      const contentId = await getOrCreateContentPlaceholder(client, normalizedPlatform, parentId, 'video', counters);
      const douyinComment = pipelineToDouyinComment(comment);
      if (!douyinComment?.cid) continue;
      await upsertDouyinComment(client, ctx, douyinComment, contentId, parentId, 'comment', counters, llmOpts);
    } else {
      const contentId = await getOrCreateContentPlaceholder(client, normalizedPlatform, parentId, 'note', counters);
      await upsertXhsPipelineComment(client, ctx, comment, contentId, parentId, counters, llmOpts);
    }
  }

  // 线索由 LH_evaluation_agent 经 POST /api/leads 写入；这里不再从 pipeline 落库线索。
}

function pipelineToDouyinComment(comment) {
  if (comment.cid && comment.user) return comment;
  const user = douyinUserFromPipelineComment(comment);
  const cid = s(comment.comment_id || comment.cid);
  if (!cid) return null;
  return {
    cid,
    text: comment.text || '',
    create_time: comment.create_time,
    digg_count: comment.digg_count,
    user,
  };
}

async function upsertXhsPipelineComment(client, ctx, comment, contentId, parentNoteId, counters, llmOpts) {
  const xhsComment = (comment.id && (comment.content !== undefined || comment.user))
    ? comment
    : {
      id: comment.comment_id || comment.id,
      content: comment.content || comment.text || '',
      time: comment.time,
      like_count: comment.like_count,
      user: comment.user || { userid: comment.commenter_id, nickname: comment.commenter_nickname },
    };
  if (!xhsComment.id) return;

  const account = normalizeXhsAccount(xhsComment.user);
  const accountId = await maybeUpsertAccount(client, account, counters);

  const rawItemId = await upsertRawItem(client, ctx, {
    platform: 'xiaohongshu', itemType: 'comment', externalId: s(xhsComment.id),
    parentExternalId: parentNoteId, authorExternalId: account?.platformAccountId,
    contentText: xhsComment.content, publishedAt: toTs(xhsComment.time), raw: xhsComment,
  }, counters);

  const commentId = await upsertComment(client, {
    platform: 'xiaohongshu', platformCommentId: s(xhsComment.id), contentId,
    authorAccountId: accountId, commentType: 'comment', body: xhsComment.content || '',
    likeCount: n(xhsComment.like_count), publishedAt: toTs(xhsComment.time),
    rawItemId, rawLatest: xhsComment,
  }, counters, ctx);

  await markRawNormalized(client, rawItemId, 'comments', commentId);
  await ensureLlmJobs(client, 'comments', commentId, ['comment_intent'], llmOpts, counters);
}

// ============================================================
// 辅助
// ============================================================

async function upsertDouyinTopics(client, contentId, textExtra, counters) {
  for (const extra of textExtra) {
    if (!extra?.hashtag_id || !extra?.hashtag_name) continue;
    const topicId = await upsertTopic(client, {
      platform: 'douyin', platformTopicId: s(extra.hashtag_id), topicType: 'hashtag',
      name: extra.hashtag_name, metrics: {}, raw: extra,
    }, counters);
    await upsertContentTopic(client, contentId, topicId, 'text_extra');
  }
}

async function upsertDouyinMedia(client, contentId, aweme, counters) {
  const covers = [aweme.video?.cover, aweme.video?.origin_cover, aweme.video?.dynamic_cover].filter(Boolean);
  let order = 0;
  for (const cover of covers) {
    await upsertMediaAsset(client, contentId, { mediaType: 'cover', url: firstUrl(cover), width: n(cover.width), height: n(cover.height), sortOrder: order, raw: cover }, counters);
    order += 1;
  }
  if (aweme.video?.play_addr) {
    await upsertMediaAsset(client, contentId, { mediaType: 'video', url: firstUrl(aweme.video.play_addr), width: n(aweme.video.width), height: n(aweme.video.height), durationMs: n(aweme.duration), sortOrder: 0, raw: aweme.video }, counters);
  }
  for (let i = 0; i < (aweme.images || []).length; i++) {
    await upsertMediaAsset(client, contentId, { mediaType: 'image', url: firstUrl(aweme.images[i]?.url_list ? aweme.images[i] : aweme.images[i]?.url), sortOrder: i, raw: aweme.images[i] }, counters);
  }
}

async function upsertLiveMedia(client, contentId, rawdata, counters) {
  const stream = rawdata.stream_url;
  if (!stream) return;
  await upsertMediaAsset(client, contentId, { mediaType: 'live_stream', url: stream.rtmp_pull_url || firstNestedStreamUrl(stream.flv_pull_url), raw: stream }, counters);
}

async function upsertXhsMedia(client, contentId, note, counters) {
  const images = note.images_list || [];
  for (let i = 0; i < images.length; i++) {
    await upsertMediaAsset(client, contentId, { mediaType: 'image', url: images[i].url_size_large || images[i].url || images[i].original, thumbnailUrl: images[i].url, width: n(images[i].width), height: n(images[i].height), sortOrder: i, raw: images[i] }, counters);
  }
  const streams = note.video_info_v2?.media?.stream;
  if (streams) {
    const candidates = [...(streams.h265 || []), ...(streams.h264 || []), ...(streams.av1 || []), ...(streams.h266 || [])];
    for (let i = 0; i < candidates.length; i++) {
      await upsertMediaAsset(client, contentId, { mediaType: 'video', url: candidates[i].master_url, width: n(candidates[i].width), height: n(candidates[i].height), durationMs: n(candidates[i].duration), sortOrder: i, raw: candidates[i] }, counters);
    }
  }
}

async function getCommentIdFromCid(client, platform, cid) {
  if (!cid) return null;
  const row = await oneOrNull(client, `select id from comments where platform = $1 and platform_comment_id = $2`, [platform, cid]);
  return row?.id || null;
}

async function oneOrNull(client, sql, params) {
  const result = await client.query(sql, params);
  return result.rows[0] || null;
}
