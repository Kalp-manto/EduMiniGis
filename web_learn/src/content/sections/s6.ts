import type { LearnPage } from '../types.ts';

const SECTION = 's6';
const SECTION_TITLE = '情景任务：人口密度专题制图';

/** AI 模拟数据版：只练习制图流程，不使用真实人口结论。 */
export const S6_PAGES: LearnPage[] = [
  {
    id: 's6-1', sectionId: SECTION, sectionTitle: SECTION_TITLE,
    title: '第 1 屏 · 先确认：这是一份 AI 测试数据', textbookPages: '第 1 屏', kind: 'scenario',
    blocks: [
      { kind: 'lead', text: '本例使用一份完全 AI/程序生成的中国人口数据。它只用于测试数据加载、属性表、分级设色和布局出图，不对应任何真实年份的人口普查或统计公报。' },
      { kind: 'note', title: '必须保留的说明', text: '无论课堂截图还是导出的 PNG，都应写明“AI 生成、非真实统计、仅供软件测试”。不要根据这份数据描述真实的人口疏密。' },
      { kind: 'list', ordered: true, items: [
        '打开教学站的平台窗口，点击“按这一节准备平台”，或在 GIS 的“示例数据与情景任务”中加载中国人口测试数据。',
        '打开图层属性表，找到 pop_ai_test、area_km2_sim、density_ai_test、year 和 warning。',
        '确认 name 是文字，其余数值字段可用于分级；阅读 warning 中的数据性质声明。',
      ] },
      { kind: 'table', head: ['字段', '含义', '能否当作真实人口指标'], rows: [
        ['pop_ai_test', 'AI 生成的模拟人口数', '不能'],
        ['area_km2_sim', '按几何估算的测试面积', '不能作为正式面积'],
        ['density_ai_test', '模拟人口密度', '不能'],
        ['warning', '数据性质与使用限制', '应保留并展示'],
      ] },
    ],
  },
  {
    id: 's6-2', sectionId: SECTION, sectionTitle: SECTION_TITLE,
    title: '第 2 屏 · 检查字段并排序', textbookPages: '第 2 屏', kind: 'scenario',
    blocks: [
      { kind: 'lead', text: '制图前先检查字段类型、数值量级和缺失情况。排序是发现异常的常用方法，但排序结果只描述模拟数据。' },
      { kind: 'list', ordered: true, items: [
        '在属性表中点击 density_ai_test 列进行排序。',
        '检查是否存在空值、非数值或异常量级；如有，记录下来，不要擅自把空值改成 0。',
        '区分人口总量 pop_ai_test 与人口密度 density_ai_test，说明二者分别表示什么。',
      ] },
      { kind: 'note', title: '完成依据', text: '能在属性表中找到并排序 density_ai_test，并向同伴解释“这是模拟密度，不是真实人口密度”。' },
    ],
  },
  {
    id: 's6-3', sectionId: SECTION, sectionTitle: SECTION_TITLE,
    title: '第 3 屏 · 分级色彩：让颜色对应数值', textbookPages: '第 3 屏', kind: 'scenario',
    blocks: [
      { kind: 'lead', text: '选择 density_ai_test 作为分级字段，而不是 pop_ai_test。分级方法、级数和色带都是制图表达选择。' },
      { kind: 'list', ordered: true, items: [
        '选中中国图层，打开“符号化”，类型选择“分级色彩”。',
        '字段选择 density_ai_test，方法选择 Jenks，尝试 5 级和一种顺序色带。',
        '应用后检查图例与颜色；可调整填充不透明度，避免底图冲淡颜色。',
        '比较人口总量字段与密度字段会产生的不同表达，但不要据此作真实人口解释。',
      ] },
      { kind: 'note', title: '平台判定边界', text: '符号化步骤由你手动完成，平台不会自动判定。请用截图或同伴核对作为完成依据。' },
    ],
  },
  {
    id: 's6-4', sectionId: SECTION, sectionTitle: SECTION_TITLE,
    title: '第 4 屏 · 布局出图与数据声明', textbookPages: '第 4 屏', kind: 'scenario',
    blocks: [
      { kind: 'lead', text: '一幅完整的专题图不仅有颜色，还应有标题、图例、比例尺、指北针和数据说明。本例最重要的图面文字是“AI 模拟测试数据”。' },
      { kind: 'list', ordered: true, items: [
        '进入布局视图，添加标题“中国人口密度（AI 模拟测试数据）”。',
        '检查图例是否对应 density_ai_test，补充比例尺和指北针。',
        '在图名下方或图外添加：“人口数值完全 AI 生成，非真实统计，仅供软件功能测试”。',
        '导出 PNG 或打印为 PDF，缩小检查文字是否清晰、声明是否可见。',
      ] },
      { kind: 'note', title: '提交内容', text: '提交一张布局图和两句话：第一句说明你如何选择分级字段；第二句说明为什么这份数据不能用于真实人口分析。' },
    ],
  },
  {
    id: 's6-5', sectionId: SECTION, sectionTitle: SECTION_TITLE,
    title: '第 5 屏 · 迁移到真实数据时要改什么', textbookPages: '第 5 屏', kind: 'scenario',
    blocks: [
      { kind: 'lead', text: '练习完成后，更重要的是知道真实研究与模拟演示之间的差别。' },
      { kind: 'table', head: ['检查项', '本次 AI 测试数据', '真实人口研究'], rows: [
        ['数值来源', '程序随机生成', '普查、统计年鉴或明确的公开数据集'],
        ['年份与口径', 'AI-SIM-2026，非真实年份', '明确统计年份、常住人口/户籍人口等口径'],
        ['面积', '几何估算，仅用于测试', '使用与统计口径一致的面积数据'],
        ['边界许可', 'Natural Earth，Public Domain', '核对边界来源、许可与适用范围'],
        ['结论', '只能评价制图操作', '才能进一步分析真实人口分布与差异'],
      ] },
      { kind: 'note', title: '本情景收口', text: '保留测试数据声明，不把模拟数值写成真实结论；如果更换为自有数据，应重新核对字段、单位、年份、面积和许可。' },
    ],
  },
];
