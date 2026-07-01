/**
 * 品牌关系注册表 API
 */

import { listBrandRegistry } from '../../shared/brand-registry.mjs';

export default async function brandsRoutes(fastify) {
  fastify.get('/api/brands/registry', async () => ({
    brands: listBrandRegistry(),
    groups: {
      dongfeng: { label: '东风系', description: '东风汽车集团旗下自主品牌与合资乘用车品牌' },
      competitor: { label: '竞品', description: '行业主要竞品品牌，不属于东风系' },
      other: { label: '其他', description: '未纳入词典的品牌名称' },
    },
  }));
}
