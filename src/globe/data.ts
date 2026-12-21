// 地理要素数据定义：洋流路径、三圈环流参数、科学图例内容

export type OceanCurrentType = 'warm' | 'cold';

export interface OceanCurrent {
  name: string;
  type: OceanCurrentType;
  // 经纬度控制点 [lon, lat]，经度范围 -180~180
  points: [number, number][];
}

/**
 * 全球主要表层洋流（暖流 / 寒流）。
 * 依据海洋地理学整理，覆盖太平洋、大西洋、印度洋、北冰洋与南大洋的完整环流系统。
 * 暖流：从低纬流向高纬（红橙色）；寒流：从高纬流向低纬（蓝色）。
 */
export const OCEAN_CURRENTS: OceanCurrent[] = [
  // ===== 暖流 =====
  {
    name: '北赤道暖流（太平洋）',
    type: 'warm',
    points: [
      [-135, 12], [-160, 10], [175, 8], [150, 8], [130, 12], [118, 15],
    ],
  },
  {
    name: '赤道逆流（太平洋）',
    type: 'warm',
    points: [
      [122, 8], [150, 8], [175, 8], [-160, 9], [-135, 9], [-110, 9],
    ],
  },
  {
    name: '南赤道暖流（太平洋）',
    type: 'warm',
    points: [
      [-80, -3], [-100, -2], [-120, -2], [-140, -1], [-160, -1], [175, -2], [155, -2],
    ],
  },
  {
    name: '南赤道暖流（大西洋）',
    type: 'warm',
    points: [
      [-30, -2], [-20, -1], [-10, 0], [0, 0], [10, 1],
    ],
  },
  {
    name: '南赤道暖流（印度洋）',
    type: 'warm',
    points: [
      [90, -5], [75, -7], [60, -9], [50, -11], [42, -14],
    ],
  },
  {
    name: '墨西哥湾流',
    type: 'warm',
    points: [
      [-83, 24], [-80, 28], [-78, 32], [-75, 36], [-70, 40], [-62, 44],
    ],
  },
  {
    name: '北大西洋暖流',
    type: 'warm',
    points: [
      [-62, 44], [-45, 50], [-25, 55], [-5, 58], [10, 54],
    ],
  },
  {
    name: '挪威暖流',
    type: 'warm',
    points: [
      [5, 60], [10, 64], [15, 68], [20, 71],
    ],
  },
  {
    name: '黑潮（日本暖流）',
    type: 'warm',
    points: [
      [122, 20], [125, 25], [128, 30], [135, 33], [142, 35], [150, 37], [160, 40],
    ],
  },
  {
    name: '北太平洋暖流',
    type: 'warm',
    points: [
      [160, 40], [178, 43], [-165, 44], [-150, 43], [-135, 40],
    ],
  },
  {
    name: '阿拉斯加暖流',
    type: 'warm',
    points: [
      [-150, 55], [-140, 57], [-132, 58], [-128, 58],
    ],
  },
  {
    name: '巴西暖流',
    type: 'warm',
    points: [
      [-35, -10], [-38, -18], [-42, -26], [-48, -34], [-54, -40],
    ],
  },
  {
    name: '东澳大利亚暖流',
    type: 'warm',
    points: [
      [150, -18], [153, -25], [155, -32], [157, -38],
    ],
  },
  {
    name: '莫桑比克暖流',
    type: 'warm',
    points: [
      [40, -15], [38, -22], [36, -28], [34, -35],
    ],
  },
  {
    name: '阿古拉斯暖流',
    type: 'warm',
    points: [
      [32, -26], [30, -32], [26, -37], [21, -40],
    ],
  },

  // ===== 寒流 =====
  {
    name: '加利福尼亚寒流',
    type: 'cold',
    points: [
      [-126, 42], [-122, 34], [-118, 27], [-112, 20],
    ],
  },
  {
    name: '秘鲁寒流（洪堡寒流）',
    type: 'cold',
    points: [
      [-76, -8], [-78, -16], [-81, -26], [-84, -36], [-87, -42],
    ],
  },
  {
    name: '本格拉寒流',
    type: 'cold',
    points: [
      [15, -22], [13, -28], [11, -34], [11, -38],
    ],
  },
  {
    name: '加那利寒流',
    type: 'cold',
    points: [
      [-12, 36], [-15, 30], [-18, 22], [-20, 14],
    ],
  },
  {
    name: '西澳大利亚寒流',
    type: 'cold',
    points: [
      [114, -24], [111, -30], [108, -36], [108, -40],
    ],
  },
  {
    name: '拉布拉多寒流',
    type: 'cold',
    points: [
      [-54, 56], [-53, 50], [-51, 44], [-50, 40],
    ],
  },
  {
    name: '东格陵兰寒流',
    type: 'cold',
    points: [
      [-20, 75], [-22, 70], [-28, 65], [-35, 62],
    ],
  },
  {
    name: '亲潮（千岛寒流）',
    type: 'cold',
    points: [
      [152, 50], [149, 45], [145, 40], [142, 36],
    ],
  },
  {
    name: '福克兰寒流',
    type: 'cold',
    points: [
      [-58, -45], [-60, -50], [-62, -53], [-64, -56],
    ],
  },
  {
    name: '索马里寒流',
    type: 'cold',
    points: [
      [50, 12], [52, 6], [53, 0], [52, -4],
    ],
  },
  {
    name: '南极绕极流（西风漂流）',
    type: 'cold',
    points: [
      [-180, -57], [-150, -57], [-120, -57], [-90, -57], [-60, -57],
      [-30, -57], [0, -57], [30, -57], [60, -57], [90, -57], [120, -57],
      [150, -57], [180, -57],
    ],
  },
];

// ===== 三圈环流（大气经圈环流）=====

export type CirculationCellName = 'Hadley' | 'Ferrel' | 'Polar';

export interface CirculationCell {
  name: string;
  hemisphere: 'N' | 'S';
  cell: CirculationCellName;
  // 纬度范围（低纬 <-> 高纬）
  latLow: number;
  latHigh: number;
}

/**
 * 三圈环流（每个半球三个）：
 * - 哈德里环流 Hadley：赤道(0°) ↔ 副热带(30°)
 * - 费雷尔环流 Ferrel：副热带(30°) ↔ 副极地(60°)
 * - 极地环流 Polar：副极地(60°) ↔ 极地(90°)
 */
export const CIRCULATION_CELLS: CirculationCell[] = [
  { name: '哈德里环流', hemisphere: 'N', cell: 'Hadley', latLow: 0, latHigh: 30 },
  { name: '费雷尔环流', hemisphere: 'N', cell: 'Ferrel', latLow: 30, latHigh: 60 },
  { name: '极地环流', hemisphere: 'N', cell: 'Polar', latLow: 60, latHigh: 90 },
  { name: '哈德里环流', hemisphere: 'S', cell: 'Hadley', latLow: -30, latHigh: 0 },
  { name: '费雷尔环流', hemisphere: 'S', cell: 'Ferrel', latLow: -60, latHigh: -30 },
  { name: '极地环流', hemisphere: 'S', cell: 'Polar', latLow: -90, latHigh: -60 },
];

// 环流圈放置的代表经度
export const CIRCULATION_LONGITUDES: number[] = [-90, 45, 180];

// ===== 气压带（纬度带）=====

export interface PressureBelt {
  name: string;
  type: 'low' | 'high';
  latMin: number;
  latMax: number;
}

export const PRESSURE_BELTS: PressureBelt[] = [
  { name: '北极高压带', type: 'high', latMin: 80, latMax: 90 },
  { name: '副极地低压带（北）', type: 'low', latMin: 55, latMax: 70 },
  { name: '副热带高压带（北）', type: 'high', latMin: 25, latMax: 38 },
  { name: '赤道低压带', type: 'low', latMin: -5, latMax: 5 },
  { name: '副热带高压带（南）', type: 'high', latMin: -38, latMax: -25 },
  { name: '副极地低压带（南）', type: 'low', latMin: -70, latMax: -55 },
  { name: '南极高压带', type: 'high', latMin: -90, latMax: -80 },
];