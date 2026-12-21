import * as turf from '@turf/turf';
import type { Feature, FeatureCollection, Polygon, LineString, Point } from 'geojson';
import type { BufferAnalysisParams, TransformParams } from '../types';
import { createBufferPro } from './spatial/bufferService';
import { unionPolygons } from './spatial/vectorOverlay';
import {
  METERS_PER_DEGREE,
  analysisCrsForBbox,
  bboxOfFeatures,
  projectFeature,
  unprojectFeature,
} from './spatial/analysisCrs';

/**
 * 缓冲区分析（兼容旧接口）
 * 内部走 P0-2 专业缓冲：米制距离、turf 7 测地线（方位等距）方案、steps=128、溶解容差。
 */
export function createBuffer(
  features: Feature[],
  params: BufferAnalysisParams
): Feature<Polygon>[] {
  const result = createBufferPro(features, params);
  const style = params.style || {
    fillColor: '#3388ff',
    fillOpacity: 0.3,
    color: '#3388ff',
    weight: 2,
  };
  return result.features.map((feature, index) => ({
    ...feature,
    properties: {
      ...feature.properties,
      _bufferStyle: style,
      _isBuffer: true,
      _bufferIndex: index,
      _originalFeatureCount: features.length,
      _bufferDistanceMeters: result.distanceMeters,
      _analysisEpsg: result.analysisEpsg,
    },
  })) as Feature<Polygon>[];
}

/**
 * 批量创建不同距离的缓冲区
 */
export function createMultipleBuffers(
  features: Feature[],
  distances: number[],
  unit: BufferAnalysisParams['unit'],
  style?: BufferAnalysisParams['style']
): Feature<Polygon>[] {
  const results: Feature<Polygon>[] = [];
  
  distances.forEach((distance, idx) => {
    const buffers = createBuffer(features, {
      distance,
      unit,
      dissolve: false,
      style: style ? {
        ...style,
        fillOpacity: Math.max(0.1, (style.fillOpacity || 0.3) - idx * 0.05),
      } : undefined,
    });
    results.push(...buffers);
  });

  return results;
}

/**
 * 要素求交
 */
export function intersectFeatures(
  feature1: Feature,
  feature2: Feature
): Feature | null {
  try {
    if (!turf.booleanIntersects(feature1, feature2)) return null;
    // turf 7 的 intersect 统一接收 FeatureCollection
    return turf.intersect(turf.featureCollection([feature1, feature2]) as never) as Feature | null;
  } catch {
    return null;
  }
}

/**
 * 要素并集
 */
export function unionFeatures(
  features: Feature[]
): Feature<Polygon> | FeatureCollection | null {
  if (features.length === 0) return null;
  if (features.length === 1) return features[0] as Feature<Polygon>;
  // P0-3：投影平面内做并集，含 cleanCoords/unkinkPolygon 与容差吸附
  const result = unionPolygons(features);
  return (result.features[0] as Feature<Polygon> | undefined) ?? null;
}

/**
 * 几何变换 - 旋转
 */
export function rotateGeometry(
  feature: Feature,
  params: TransformParams
): Feature {
  const { angle, origin } = params;
  if (angle === undefined) return feature;
  
  const center = origin 
    ? turf.point(origin) 
    : turf.center(feature);
  
  return turf.transformRotate(feature, angle, { pivot: center.geometry.coordinates as any });
}

/**
 * 几何变换 - 缩放
 */
export function scaleGeometry(
  feature: Feature,
  params: TransformParams
): Feature {
  const { scale, origin } = params;
  if (!scale) return feature;
  
  const center = origin 
    ? turf.point(origin) 
    : turf.center(feature);
  
  return turf.transformScale(feature, scale[0], { origin: center.geometry.coordinates as any });
}

/**
 * 几何变换 - 平移
 *
 * translation = [经度偏移(东), 纬度偏移(北)]，单位：度。
 * 先把「度」换算成米（经向乘 cosφ），再用米制 transformTranslate，
 * 否则 turf 会把“1 度”当成 1 度大圆弧（约 111 km），
 * 在 30°N 处向东实际会位移 1/cos30° ≈ 1.15 度经度。
 */
export function translateGeometry(
  feature: Feature,
  params: TransformParams
): Feature {
  const { translation } = params;
  if (!translation) return feature;
  const [dLng, dLat] = translation;
  if (!dLng && !dLat) return feature;

  const center = params.origin ? turf.point(params.origin) : turf.center(feature);
  const lat = (center.geometry.coordinates as [number, number])[1];
  const cosLat = Math.cos((lat * Math.PI) / 180);

  // 度 → 米（一阶近似：1° 经度 ≈ 111.32 km·cosφ，1° 纬度 ≈ 111.32 km）
  const eastMeters = dLng * METERS_PER_DEGREE * cosLat;
  const northMeters = dLat * METERS_PER_DEGREE;
  const distance = Math.hypot(eastMeters, northMeters);
  if (distance === 0) return feature;

  // turf bearing：从正北起顺时针（0 = 北，90 = 东）
  const bearing = (Math.atan2(eastMeters, northMeters) * 180) / Math.PI;
  return turf.transformTranslate(feature, distance, bearing, { units: 'meters' });
}

/**
 * 计算面积
 */
export function calculateArea(feature: Feature): number {
  return turf.area(feature);
}

/**
 * 计算长度
 */
export function calculateLength(feature: Feature<LineString>): number {
  return turf.length(feature, { units: 'meters' });
}

/**
 * 计算距离
 */
export function calculateDistance(point1: Feature<Point>, point2: Feature<Point>): number {
  return turf.distance(point1, point2, { units: 'meters' });
}

/**
 * 获取质心
 */
export function getCentroid(feature: Feature): Feature<Point> {
  return turf.centroid(feature);
}

/**
 * 获取边界框
 */
export function getBBox(feature: Feature): [number, number, number, number] {
  return turf.bbox(feature) as [number, number, number, number];
}

/**
 * 要素简化
 * @param toleranceMeters 容差，单位：米。投影到分析平面后按米简化，再转回经纬度；
 *   旧的 0.001（度）按纬度换算约等于 111 m，但经向在 30°N 只有约 96.5 m。
 */
export function simplifyFeature(feature: Feature, toleranceMeters: number): Feature {
  if (!(toleranceMeters > 0)) return feature;
  const crs = analysisCrsForBbox(bboxOfFeatures([feature]));
  const projected = projectFeature(feature, crs);
  const simplified = turf.simplify(projected, { tolerance: toleranceMeters, highQuality: true });
  return unprojectFeature(simplified, crs);
}

/**
 * 点在线上
 */
export function pointOnLine(
  line: Feature<LineString>,
  distance: number
): Feature<Point> {
  return turf.along(line, distance, { units: 'meters' });
}

/**
 * 中点
 */
export function midpoint(point1: Feature<Point>, point2: Feature<Point>): Feature<Point> {
  return turf.midpoint(point1, point2);
}

/**
 * IDW 空间插值
 */
export function idwInterpolation(
  points: Feature<Point>[],
  bounds: [number, number, number, number],
  cellSize: number,
  power: number = 2
): Feature<Polygon>[] {
  const [minX, minY, maxX, maxY] = bounds;
  const grid: Feature<Polygon>[] = [];
  
  for (let x = minX; x <= maxX; x += cellSize) {
    for (let y = minY; y <= maxY; y += cellSize) {
      let weightSum = 0;
      let valueSum = 0;
      
      const targetPoint = turf.point([x, y]);
      
      for (const p of points) {
        const dist = turf.distance(targetPoint, p, { units: 'meters' });
        if (dist === 0) {
          // 插值点恰好落在站点上：直接采用该站点值，避免被其他站点稀释
          valueSum = (p.properties?.value as number) || 0;
          weightSum = 1;
          break;
        }
        const weight = 1 / Math.pow(dist, power);
        weightSum += weight;
        valueSum += weight * ((p.properties?.value as number) || 0);
      }
      
      const value = weightSum > 0 ? valueSum / weightSum : 0;
      const cell = turf.polygon([[
        [x, y],
        [x + cellSize, y],
        [x + cellSize, y + cellSize],
        [x, y + cellSize],
        [x, y]
      ]], { value });
      
      grid.push(cell);
    }
  }
  
  return grid;
}

/**
 * 创建网格
 */
export function createGrid(
  bounds: [number, number, number, number],
  cellSize: number
): Feature<Polygon>[] {
  const [minX, minY, maxX, maxY] = bounds;
  const grid: Feature<Polygon>[] = [];
  
  for (let x = minX; x < maxX; x += cellSize) {
    for (let y = minY; y < maxY; y += cellSize) {
      grid.push(turf.polygon([[
        [x, y],
        [x + cellSize, y],
        [x + cellSize, y + cellSize],
        [x, y + cellSize],
        [x, y]
      ]]));
    }
  }
  
  return grid;
}

/**
 * 要素包含检测
 */
export function containsPoint(polygon: Feature<Polygon>, point: Feature<Point>): boolean {
  return turf.booleanPointInPolygon(point, polygon);
}

/**
 * 要素相交检测
 */
export function featuresIntersect(feature1: Feature, feature2: Feature): boolean {
  return turf.booleanIntersects(feature1, feature2);
}

/**
 * 要素相离检测
 */
export function featuresDisjoint(feature1: Feature, feature2: Feature): boolean {
  return turf.booleanDisjoint(feature1, feature2);
}
