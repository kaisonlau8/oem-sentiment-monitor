/**
 * 飞书多维表格 (Bitable) API 客户端
 */

const FEISHU_API = 'https://open.feishu.cn/open-apis';

const CONFIG_TABLE_NAMES = {
  competitorGroups: '竞品组',
  competitorAccounts: '竞品账号',
  keywordGroups: '关键词组',
  keywords: '关键词',
};

const EXPORT_TABLE_NAMES = {
  commentsMaster: '评论总表',
};

const TABLE_NAMES = { ...CONFIG_TABLE_NAMES, ...EXPORT_TABLE_NAMES };

const PLATFORM_MAP = {
  抖音: 'douyin',
  小红书: 'xiaohongshu',
};

export function parseBitableUrl(url) {
  const match = String(url || '').match(/\/base\/([A-Za-z0-9]+)/);
  if (!match) throw new Error('无效的多维表格链接，应包含 /base/ 路径');
  return match[1];
}

export function mapPlatform(label) {
  if (!label) return null;
  return PLATFORM_MAP[String(label).trim()] ?? null;
}

export function textField(fields, name) {
  const v = fields?.[name];
  if (v == null) return null;
  if (typeof v === 'string') return v.trim() || null;
  if (typeof v === 'number') return String(v);
  return null;
}

/** 人员字段（创建人等）：取展示名便于按人索引 */
export function personField(fields, name) {
  const v = fields?.[name];
  if (v == null) return null;
  if (typeof v === 'string') return v.trim() || null;
  if (Array.isArray(v) && v.length > 0) {
    const p = v[0];
    if (typeof p === 'string') return p.trim() || null;
    return (p.name || p.en_name || p.email || p.id || null)?.toString().trim() || null;
  }
  if (typeof v === 'object') {
    return (v.name || v.en_name || v.email || v.id || null)?.toString().trim() || null;
  }
  return null;
}

/** 从双向关联字段提取关联记录的 record_id 列表 */
export function linkRecordIds(fields, name) {
  const v = fields?.[name];
  if (!Array.isArray(v) || v.length === 0) return [];
  const ids = [];
  for (const item of v) {
    if (item?.record_ids) ids.push(...item.record_ids);
    else if (item?.record_id) ids.push(item.record_id);
  }
  return ids;
}

export class FeishuBitableClient {
  constructor(appId, appSecret) {
    this.appId = appId;
    this.appSecret = appSecret;
    this._token = null;
    this._tokenExpiry = 0;
  }

  async getTenantAccessToken() {
    if (this._token && Date.now() < this._tokenExpiry - 60_000) {
      return this._token;
    }
    const res = await fetch(`${FEISHU_API}/auth/v3/tenant_access_token/internal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app_id: this.appId, app_secret: this.appSecret }),
    });
    const data = await res.json();
    if (data.code !== 0) throw new Error(`飞书鉴权失败: ${data.msg}`);
    this._token = data.tenant_access_token;
    this._tokenExpiry = Date.now() + (data.expire ?? 7200) * 1000;
    return this._token;
  }

  async request(path, options = {}) {
    const token = await this.getTenantAccessToken();
    const res = await fetch(`${FEISHU_API}${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...options.headers,
      },
    });
    const data = await res.json();
    if (data.code !== 0) {
      throw new Error(`飞书 API 错误: ${data.msg} (code ${data.code})`);
    }
    return data.data;
  }

  async listTables(appToken) {
    const tables = [];
    let pageToken;
    do {
      const params = new URLSearchParams({ page_size: '100' });
      if (pageToken) params.set('page_token', pageToken);
      const data = await this.request(`/bitable/v1/apps/${appToken}/tables?${params}`);
      tables.push(...(data.items ?? []));
      pageToken = data.has_more ? data.page_token : null;
    } while (pageToken);
    return tables;
  }

  async listRecords(appToken, tableId) {
    const records = [];
    let pageToken;
    do {
      const params = new URLSearchParams({ page_size: '500' });
      if (pageToken) params.set('page_token', pageToken);
      const data = await this.request(
        `/bitable/v1/apps/${appToken}/tables/${tableId}/records?${params}`,
      );
      records.push(...(data.items ?? []));
      pageToken = data.has_more ? data.page_token : null;
    } while (pageToken);
    return records;
  }

  resolveTableIds(tables, names = TABLE_NAMES) {
    const byName = Object.fromEntries(tables.map((t) => [t.name, t.table_id]));
    const result = {};
    for (const [key, name] of Object.entries(names)) {
      result[key] = byName[name] ?? null;
    }
    return result;
  }

  async listFields(appToken, tableId) {
    const fields = [];
    let pageToken;
    do {
      const params = new URLSearchParams({ page_size: '100' });
      if (pageToken) params.set('page_token', pageToken);
      const data = await this.request(
        `/bitable/v1/apps/${appToken}/tables/${tableId}/fields?${params}`,
      );
      fields.push(...(data.items ?? []));
      pageToken = data.has_more ? data.page_token : null;
    } while (pageToken);
    return fields;
  }

  async createRecord(appToken, tableId, fields) {
    const data = await this.request(`/bitable/v1/apps/${appToken}/tables/${tableId}/records`, {
      method: 'POST',
      body: JSON.stringify({ fields }),
    });
    return data.record;
  }

  async updateRecord(appToken, tableId, recordId, fields) {
    const data = await this.request(
      `/bitable/v1/apps/${appToken}/tables/${tableId}/records/${recordId}`,
      {
        method: 'PUT',
        body: JSON.stringify({ fields }),
      },
    );
    return data.record;
  }

  async batchCreateRecords(appToken, tableId, records) {
    const data = await this.request(
      `/bitable/v1/apps/${appToken}/tables/${tableId}/records/batch_create`,
      {
        method: 'POST',
        body: JSON.stringify({ records: records.map((fields) => ({ fields })) }),
      },
    );
    return data.records ?? [];
  }

  async batchUpdateRecords(appToken, tableId, records) {
    const data = await this.request(
      `/bitable/v1/apps/${appToken}/tables/${tableId}/records/batch_update`,
      {
        method: 'POST',
        body: JSON.stringify({
          records: records.map(({ recordId, fields }) => ({ record_id: recordId, fields })),
        }),
      },
    );
    return data.records ?? [];
  }

  async batchDeleteRecords(appToken, tableId, recordIds) {
    const data = await this.request(
      `/bitable/v1/apps/${appToken}/tables/${tableId}/records/batch_delete`,
      {
        method: 'POST',
        body: JSON.stringify({ records: recordIds }),
      },
    );
    return data.records ?? [];
  }

  async searchRecordsByField(appToken, tableId, fieldName, value) {
    const data = await this.request(
      `/bitable/v1/apps/${appToken}/tables/${tableId}/records/search`,
      {
        method: 'POST',
        body: JSON.stringify({
          filter: {
            conjunction: 'and',
            conditions: [{ field_name: fieldName, operator: 'is', value: [String(value)] }],
          },
          page_size: 1,
        }),
      },
    );
    return data.items ?? [];
  }

  async testConnection(appToken) {
    const tables = await this.listTables(appToken);
    const tableIds = this.resolveTableIds(tables);
    const configTableIds = this.resolveTableIds(tables, CONFIG_TABLE_NAMES);
    const missing = Object.entries(CONFIG_TABLE_NAMES)
      .filter(([key]) => !configTableIds[key])
      .map(([, name]) => name);
    const missingExport = Object.entries(EXPORT_TABLE_NAMES)
      .filter(([key]) => !tableIds[key])
      .map(([, name]) => name);
    return {
      tables: tables.map((t) => ({ name: t.name, table_id: t.table_id })),
      table_ids: tableIds,
      missing_tables: missing,
      missing_export_tables: missingExport,
    };
  }
}

export { TABLE_NAMES, CONFIG_TABLE_NAMES, EXPORT_TABLE_NAMES };
