/**
 * TikHub API 调用层
 * 封装 17 个端点 + 速率控制 + 重试 + 缓存 + 分页
 */

import { resolveDouyinSecUid as resolveDouyinSecUidImpl } from './douyin-account-resolver.mjs';

const BASE_URL = process.env.TIKHUB_BASE_URL || 'https://api.tikhub.io';

function isNetworkError(err) {
  const code = err?.cause?.code || err?.code;
  return (
    err?.message === 'fetch failed'
    || (code && String(code).startsWith('UND_ERR'))
  );
}

function enrichFetchError(err) {
  const cause = err?.cause;
  const detail = [cause?.code, cause?.message].filter(Boolean).join(' — ');
  return new Error(detail ? `fetch failed (${detail})` : 'fetch failed');
}

// ============================================================
// 端点定义
// ============================================================

export const ENDPOINTS = {
  // 抖音
  douyin_video_search: {
    id: '01', platform: 'douyin', jsonType: 'douyin_video_search_v2',
    method: 'POST', path: '/api/v1/douyin/search/fetch_video_search_v2',
    requiredParams: ['keyword'], description: '抖音视频搜索',
  },
  douyin_video_search_web: {
    id: '02', platform: 'douyin', jsonType: 'douyin_web_video_search_v2',
    method: 'GET', path: '/api/v1/douyin/web/fetch_video_search_result_v2',
    requiredParams: ['keyword'], description: '抖音视频搜索(兜底)',
  },
  douyin_live_search: {
    id: '03', platform: 'douyin', jsonType: 'douyin_live_search_v1',
    method: 'POST', path: '/api/v1/douyin/search/fetch_live_search_v1',
    requiredParams: ['keyword'], description: '抖音直播搜索(8字段必填)',
  },
  douyin_video_comments: {
    id: '04', platform: 'douyin', jsonType: 'douyin_video_comments',
    method: 'GET', path: '/api/v1/douyin/web/fetch_video_comments',
    requiredParams: ['aweme_id'], description: '抖音视频评论',
  },
  douyin_user_posts: {
    id: '05', platform: 'douyin', jsonType: 'douyin_user_post_videos',
    method: 'GET', path: '/api/v1/douyin/web/fetch_user_post_videos',
    requiredParams: ['sec_user_id'], description: '抖音作者作品',
  },
  douyin_user_profile: {
    id: '06', platform: 'douyin', jsonType: 'douyin_user_profile',
    method: 'GET', path: '/api/v1/douyin/web/handler_user_profile',
    requiredParams: ['sec_user_id'], description: '抖音作者主页',
  },
  douyin_challenge_search: {
    id: '07', platform: 'douyin', jsonType: 'douyin_challenge_search_v2',
    method: 'POST', path: '/api/v1/douyin/search/fetch_challenge_search_v2',
    requiredParams: ['keyword'], description: '抖音话题搜索',
  },
  douyin_user_search: {
    id: '08', platform: 'douyin', jsonType: 'douyin_user_search_v2',
    method: 'POST', path: '/api/v1/douyin/search/fetch_user_search_v2',
    requiredParams: ['keyword'], description: '抖音账号搜索',
  },
  // 小红书
  xhs_search_users: {
    id: '10', platform: 'xiaohongshu', jsonType: 'xhs_user_search',
    method: 'GET', path: '/api/v1/xiaohongshu/app_v2/search_users',
    requiredParams: ['keyword'], description: '小红书用户搜索',
  },
  xhs_search_notes: {
    id: '11', platform: 'xiaohongshu', jsonType: 'xhs_search_notes',
    method: 'GET', path: '/api/v1/xiaohongshu/app_v2/search_notes',
    requiredParams: ['keyword'], description: '小红书笔记搜索',
  },
  xhs_note_detail: {
    id: '12', platform: 'xiaohongshu', jsonType: 'xhs_web_v3_note_detail',
    method: 'GET', path: '/api/v1/xiaohongshu/web_v3/fetch_note_detail',
    requiredParams: ['note_id', 'xsec_token'], description: '小红书笔记详情',
  },
  xhs_note_comments: {
    id: '13', platform: 'xiaohongshu', jsonType: 'xhs_note_comments',
    method: 'GET', path: '/api/v1/xiaohongshu/app_v2/get_note_comments',
    requiredParams: ['note_id'], description: '小红书笔记评论',
  },
  xhs_user_info: {
    id: '14', platform: 'xiaohongshu', jsonType: 'xhs_user_info',
    method: 'GET', path: '/api/v1/xiaohongshu/app_v2/get_user_info',
    requiredParams: ['user_id'], description: '小红书用户信息',
  },
  xhs_user_notes: {
    id: '15', platform: 'xiaohongshu', jsonType: 'xhs_user_posted_notes',
    method: 'GET', path: '/api/v1/xiaohongshu/app_v2/get_user_posted_notes',
    requiredParams: ['user_id'], description: '小红书用户笔记',
  },
};

// ============================================================
// 速率控制器（令牌桶，跨任务共享单例）
// ============================================================

let _globalLimiter = null;

export function getSharedRateLimiter(rpm) {
  if (!_globalLimiter) {
    _globalLimiter = new RateLimiter(rpm);
  }
  return _globalLimiter;
}

export function resetSharedRateLimiter() {
  _globalLimiter = null;
}

export function setSharedRpm(rpm) {
  const limiter = getSharedRateLimiter(rpm);
  limiter.setRpm(rpm);
  return limiter.rpm;
}

export class RateLimiter {
  constructor(rpm = 30) {
    this.setRpm(rpm);
    this.lastCall = 0;
    this.queue = [];
    this.processing = false;
  }

  setRpm(rpm) {
    let n = parseInt(rpm, 10);
    if (Number.isNaN(n)) n = 30;
    n = Math.max(1, Math.min(100, n));
    this.rpm = n;
    this.interval = 60_000 / n;
  }

  async acquire(signal) {
    return new Promise((resolve, reject) => {
      const handler = () => reject(new Error('cancelled'));
      if (signal) {
        if (signal.aborted) { reject(new Error('cancelled')); return; }
        signal.addEventListener('abort', handler, { once: true });
      }
      this.queue.push(() => {
        if (signal) signal.removeEventListener('abort', handler);
        resolve();
      });
      this._drain();
    });
  }

  _drain() {
    if (this.processing || this.queue.length === 0) return;
    this.processing = true;

    const now = Date.now();
    const wait = Math.max(0, this.interval - (now - this.lastCall));

    setTimeout(() => {
      this.lastCall = Date.now();
      const resolve = this.queue.shift();
      resolve();
      this.processing = false;
      if (this.queue.length > 0) this._drain();
    }, wait);
  }
}

// ============================================================
// TikHub 客户端
// ============================================================

export class TikHubClient {
  constructor(token, options = {}) {
    this.token = token || process.env.TIKHUB_API_TOKEN || '';
    this.baseUrl = options.baseUrl || BASE_URL;
    this.limiter = options.limiter || getSharedRateLimiter(options.rpm || 30);
    this.signal = options.signal || null; // AbortController.signal for task cancellation
    this.maxRetries = options.maxRetries ?? 3;
    this.timeout = options.timeout ?? 15_000;
    this.onApiCall = options.onApiCall || null;
  }

  // ---- 核心 HTTP 请求 ----

  async request(endpoint, params = {}, options = {}) {
    const def = ENDPOINTS[endpoint];
    if (!def) throw new Error(`unknown endpoint: ${endpoint}`);

    // 取消检查
    if (this.signal?.aborted) throw new Error('cancelled');

    // 参数校验
    for (const p of def.requiredParams) {
      if (params[p] === undefined || params[p] === null) {
        throw new Error(`missing required param: ${p} for ${endpoint}`);
      }
    }

    await this.limiter.acquire(this.signal);

    const url = new URL(def.path, this.baseUrl);
    const startTime = Date.now();
    let lastError;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      // 每次重试前检查取消
      if (this.signal?.aborted) throw new Error('cancelled');

      try {
        // 合并超时 signal 和取消 signal
        const timeoutSignal = AbortSignal.timeout(this.timeout);
        const signals = [timeoutSignal];
        if (this.signal) signals.push(this.signal);
        const combinedSignal = signals.length > 1 ? AbortSignal.any(signals) : timeoutSignal;

        let response;
        if (def.method === 'POST') {
          response = await fetch(url.toString(), {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${this.token}`,
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify(this._buildPostBody(endpoint, params)),
            signal: combinedSignal,
          });
        } else {
          for (const [k, v] of Object.entries(this._buildGetParams(endpoint, params))) {
            if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
          }
          response = await fetch(url.toString(), {
            headers: {
              Authorization: `Bearer ${this.token}`,
              Accept: 'application/json',
            },
            signal: combinedSignal,
          });
        }

        const body = await response.json();
        const elapsed = Date.now() - startTime;

        // 记录 API 调用
        const apiCallInfo = {
          endpoint: def.path,
          method: def.method,
          httpStatus: response.status,
          cached: !!body?.cache_url,
          charged: response.status === 200,
          responseMs: elapsed,
        };
        if (this.onApiCall) this.onApiCall(apiCallInfo);

        // HTTP 错误处理
        if (response.status === 429) {
          const retryAfter = parseInt(response.headers.get('Retry-After') || '60', 10) * 1000;
          lastError = new Error(`rate limited, retry after ${retryAfter}ms`);
          if (attempt < this.maxRetries) {
            await this._sleep(retryAfter);
            continue;
          }
          throw lastError;
        }

        if (response.status >= 500) {
          lastError = new Error(`server error ${response.status}`);
          if (attempt < this.maxRetries) {
            await this._sleep(1000 * Math.pow(2, attempt));
            continue;
          }
          throw lastError;
        }

        if (response.status === 400 && endpoint === 'douyin_live_search') {
          // 抖音直播搜索偶发 400，重试一次
          lastError = new Error(`douyin live search 400`);
          if (attempt < 1) {
            await this._sleep(2000);
            continue;
          }
        }

        // 封装响应
        return this._wrapResponse(def, params, body, response.status, elapsed);
      } catch (err) {
        // 任务被取消，立即抛出，不重试
        if (err.message === 'cancelled' || (this.signal?.aborted)) {
          throw new Error('cancelled');
        }
        if (err.name === 'TimeoutError' || err.name === 'AbortError') {
          lastError = new Error(`request timeout after ${this.timeout}ms`);
        } else if (isNetworkError(err)) {
          lastError = enrichFetchError(err);
        } else if (!lastError) {
          lastError = err;
        }

        if (attempt < this.maxRetries) {
          // 网络层失败（含 TLS/连接超时）也做指数退避，避免 4 次连续打满导致 ~20s 内全部失败
          await this._sleep(1000 * Math.pow(2, attempt));
          continue;
        }

        throw lastError;
      }
    }
    throw lastError;
  }

  // ---- 分页迭代 ----

  async *requestPaginated(endpoint, params = {}, options = {}) {
    const maxPages = options.maxPages ?? 3;
    let iterations = 0;
    let cursor = params.cursor ?? 0;
    let searchId = params.search_id || '';
    let backtrace = params.backtrace || '';
    let xhsPage = params.page ?? 1;

    while (iterations < maxPages) {
      const pageParams = { ...params };
      if (this._usesPagePagination(endpoint)) {
        pageParams.page = xhsPage;
      } else {
        pageParams.cursor = cursor;
        if (searchId) pageParams.search_id = searchId;
        if (backtrace) pageParams.backtrace = backtrace;
      }

      const result = await this.request(endpoint, pageParams, options);
      yield result;

      if (!this._extractHasMore(endpoint, result.body)) break;

      if (this._usesPagePagination(endpoint)) {
        const nextPage = this._extractNextCursor(endpoint, result.body);
        if (nextPage == null) break;
        xhsPage = nextPage;
      } else {
        const nextCursor = this._extractNextCursor(endpoint, result.body);
        if (nextCursor == null) break;
        cursor = nextCursor;
        searchId = this._extractSearchId(endpoint, result.body) ?? searchId;
        backtrace = this._extractBacktrace(endpoint, result.body) ?? backtrace;
      }
      iterations += 1;
    }
  }

  /** 抖音号 / unique_id / 主页链接 → sec_uid */
  async resolveDouyinSecUid(rawId, options = {}) {
    return resolveDouyinSecUidImpl(this, rawId, { ...options, signal: this.signal });
  }

  /** 小红书号 / red_id → user_id（24 位 hex） */
  async resolveXhsUserId(rawId) {
    // 如果已经是 24 位 hex 格式，直接返回
    if (/^[0-9a-f]{24}$/.test(rawId)) {
      return { user_id: rawId, input: rawId, resolved: false };
    }
    // 否则通过搜索用户 API 解析
    const result = await this.request('xhs_search_users', { keyword: rawId, page: 1 });
    const users = result.body?.data?.data?.users ?? [];
    const match = users.find(u => String(u.red_id) === String(rawId)) || users[0];
    if (!match?.id) {
      throw new Error(`无法解析小红书号 "${rawId}" 为 user_id，搜索返回 ${users.length} 条结果`);
    }
    return { user_id: match.id, red_id: match.red_id, nickname: match.nickname, input: rawId, resolved: true };
  }

  // ---- 编排：抖音竞品监控 ----

  async runDouyinCompetitorMonitor(secUserId, options = {}) {
    const maxPosts = options.maxPosts ?? 5;
    const maxCommentPages = options.maxCommentPages ?? 5;
    const results = { posts: [], comments: [] };

    // 1. 拉竞品作品（翻页获取 maxPosts 条）
    let allAweme = [];
    let cursor = 0;
    while (allAweme.length < maxPosts) {
      const posts = await this.request('douyin_user_posts', {
        sec_user_id: secUserId,
        max_cursor: cursor,
        count: Math.min(maxPosts - allAweme.length, 20),
      });
      const awemeList = posts.body?.data?.aweme_list ?? [];
      if (awemeList.length === 0) break;
      allAweme.push(...awemeList);
      if (!this._extractHasMore('douyin_user_posts', posts.body)) break;
      cursor = this._extractNextCursor('douyin_user_posts', posts.body);
      if (!cursor && cursor !== 0) break;
    }
    results.posts = allAweme.slice(0, maxPosts);

    // 2. 对每条作品翻页拉评论
    for (const aweme of results.posts) {
      let commentCursor = 0;
      let pages = 0;
      while (pages < maxCommentPages) {
        const comments = await this.request('douyin_video_comments', {
          aweme_id: aweme.aweme_id,
          cursor: commentCursor,
          count: 20,
        });
        const commentList = comments.body?.data?.comments ?? [];
        results.comments.push(...commentList);
        pages += 1;
        if (!this._extractHasMore('douyin_video_comments', comments.body)) break;
        commentCursor = this._extractNextCursor('douyin_video_comments', comments.body);
        if (!commentCursor && commentCursor !== 0) break;
      }
    }

    // 线索识别已完全交给 LH_evaluation_agent（评论→线索评分 Agent）。
    // 这里只抓取 posts/comments，不再做关键词占位筛线索。
    return results;
  }

  // ---- 编排：小红书竞品监控 ----

  async runXhsCompetitorMonitor(userId, options = {}) {
    const maxNotes = options.maxNotes ?? 5;
    const maxCommentPages = options.maxCommentPages ?? 5;
    const results = { notes: [], comments: [], userInfo: null };

    // 1. 拉竞品用户信息
    const userInfoResp = await this.request('xhs_user_info', { user_id: userId });
    results.userInfo = userInfoResp.body?.data?.data ?? null;

    // 2. 拉竞品笔记（翻页获取 maxNotes 条）
    let allNotes = [];
    let noteCursor = '';
    let noteIndex = 0;
    while (allNotes.length < maxNotes) {
      const notesResp = await this.request('xhs_user_notes', {
        user_id: userId, cursor: noteCursor,
      });
      const noteList = notesResp.body?.data?.data?.notes ?? [];
      if (noteList.length === 0) break;
      allNotes.push(...noteList);
      if (!this._extractHasMore('xhs_user_notes', notesResp.body)) break;
      const nextCursor = this._extractNextCursor('xhs_user_notes', notesResp.body);
      noteCursor = nextCursor ?? '';
      noteIndex += 1;
      if (noteIndex >= 20) break;
    }
    results.notes = allNotes.slice(0, maxNotes);

    // 3. 对每条笔记翻页拉评论
    for (const note of results.notes) {
      let commentCursor = '';
      let pages = 0;
      while (pages < maxCommentPages) {
        const comments = await this.request('xhs_note_comments', {
          note_id: note.id,
          cursor: commentCursor,
          index: pages,
        });
        const commentList = comments.body?.data?.data?.comments ?? [];
        results.comments.push(...commentList);
        pages += 1;
        if (!this._extractHasMore('xhs_note_comments', comments.body)) break;
        commentCursor = this._extractNextCursor('xhs_note_comments', comments.body) ?? '';
      }
    }

    // 线索识别已完全交给 LH_evaluation_agent（评论→线索评分 Agent）。
    // 这里只抓取 notes/comments，不再做关键词占位筛线索。
    return results;
  }

  // ---- 内部方法 ----

  _buildPostBody(endpoint, params) {
    const base8 = {
      keyword: params.keyword || '',
      cursor: Number(params.cursor) || 0,
      sort_type: String(params.sort_type ?? '0'),
      publish_time: String(params.publish_time ?? '0'),
      filter_duration: String(params.filter_duration ?? '0'),
      content_type: String(params.content_type ?? '0'),
      search_id: params.search_id || '',
      backtrace: params.backtrace || '',
    };

    switch (endpoint) {
      case 'douyin_video_search':
        return { ...base8, publish_time: String(params.publish_time ?? '1'), content_type: '1' };
      case 'douyin_live_search':
        return base8;
      case 'douyin_challenge_search':
        return base8;
      case 'douyin_user_search':
        return { keyword: params.keyword || '', cursor: Number(params.cursor) || 0 };
      default:
        return base8;
    }
  }

  _buildGetParams(endpoint, params) {
    switch (endpoint) {
      case 'douyin_video_search_web':
        return {
          keyword: params.keyword,
          sort_type: `_${params.sort_type ?? 0}`,
          publish_time: `_${params.publish_time ?? 1}`,
          filter_duration: `_${params.filter_duration ?? 0}`,
          page: params.page ?? 1,
        };
      case 'douyin_video_comments':
        return { aweme_id: params.aweme_id, cursor: params.cursor ?? 0, count: params.count ?? 20 };
      case 'douyin_user_posts':
        return { sec_user_id: params.sec_user_id, max_cursor: params.max_cursor ?? 0, count: params.count ?? 20 };
      case 'douyin_user_profile':
        return { sec_user_id: params.sec_user_id };
      case 'xhs_search_notes':
        return { keyword: params.keyword, page: params.page ?? 1 };
      case 'xhs_search_users':
        return { keyword: params.keyword, page: params.page ?? 1 };
      case 'xhs_note_detail':
        return { note_id: params.note_id, xsec_token: params.xsec_token };
      case 'xhs_note_comments':
        return {
          note_id: params.note_id,
          cursor: params.cursor ?? '',
          index: params.index ?? 0,
          pageArea: 'UNFOLDED',
          sort_strategy: 'latest_v2',
        };
      case 'xhs_user_info':
        return { user_id: params.user_id };
      case 'xhs_user_notes':
        return { user_id: params.user_id, cursor: params.cursor ?? '' };
      default:
        return params;
    }
  }

  _wrapResponse(endpointDef, params, body, httpStatus, elapsed) {
    const ok = httpStatus >= 200 && httpStatus < 300;
    const tikhubCode = body?.code ?? null;
    const businessStatus = tikhubCode === 200 ? 'ok'
      : tikhubCode ? `tikhub_error_${tikhubCode}`
        : 'no_body';

    return {
      meta: {
        endpoint: endpointDef.path,
        method: endpointDef.method,
        httpStatus,
        ok,
        businessStatus,
        responseMs: elapsed,
        params,
      },
      body,
      cacheUrl: body?.cache_url || null,
    };
  }

  _usesPagePagination(endpoint) {
    return endpoint === 'xhs_search_notes' || endpoint === 'xhs_search_users';
  }

  _isDouyinSearchEndpoint(endpoint) {
    return endpoint === 'douyin_video_search'
      || endpoint === 'douyin_video_search_web'
      || endpoint === 'douyin_challenge_search';
  }

  _douyinSearchConfig(body) {
    return body?.data?.business_config ?? null;
  }

  _truthyHasMore(value) {
    return value === 1 || value === true || value === '1';
  }

  _extractHasMore(endpoint, body) {
    if (!body?.data) return false;
    // 抖音关键词/话题搜索（POST v2 与 Web 兜底共用 business_config）
    if (this._isDouyinSearchEndpoint(endpoint)) {
      const cfg = this._douyinSearchConfig(body);
      return cfg ? this._truthyHasMore(cfg.has_more) : false;
    }
    // 抖音评论
    if (endpoint === 'douyin_video_comments') return (body.data.has_more ?? 0) === 1;
    // 抖音用户作品
    if (endpoint === 'douyin_user_posts') return (body.data.has_more ?? 0) === 1;
    // 抖音用户搜索
    if (endpoint === 'douyin_user_search') return body.data?.data?.has_more ?? false;
    // 小红书笔记/用户搜索（page + next_page）
    if (this._usesPagePagination(endpoint)) {
      const data = body.data;
      if (!data || data.next_page == null) return false;
      return Number(data.next_page) > Number(data.page ?? 0);
    }
    // 小红书评论
    if (endpoint === 'xhs_note_comments') return body.data?.data?.has_more ?? false;
    // 小红书用户笔记
    if (endpoint === 'xhs_user_notes') return body.data?.data?.has_more ?? false;
    return false;
  }

  _extractNextCursor(endpoint, body) {
    if (!body?.data) return null;
    if (this._isDouyinSearchEndpoint(endpoint)) {
      const next = this._douyinSearchConfig(body)?.next_page;
      if (!next || next.cursor == null) return null;
      return Number(next.cursor);
    }
    if (endpoint === 'douyin_video_comments') return body.data.cursor;
    if (endpoint === 'douyin_user_posts') return body.data.cursor;
    if (endpoint === 'douyin_user_search') return body.data?.data?.cursor;
    if (this._usesPagePagination(endpoint)) {
      const nextPage = body.data?.next_page;
      return nextPage == null ? null : Number(nextPage);
    }
    if (endpoint === 'xhs_note_comments') return body.data?.data?.cursor;
    if (endpoint === 'xhs_user_notes') return body.data?.data?.cursor;
    return null;
  }

  _extractSearchId(endpoint, body) {
    if (!body?.data) return null;
    if (this._isDouyinSearchEndpoint(endpoint)) {
      return body.data?.business_config?.next_page?.search_id
        || body.data?.log?.search_id
        || body.data?.search_id
        || null;
    }
    return null;
  }

  _extractBacktrace(endpoint, body) {
    if (!this._isDouyinSearchEndpoint(endpoint)) return null;
    return body?.data?.business_config?.backtrace || null;
  }

  _sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }
}

export default TikHubClient;
