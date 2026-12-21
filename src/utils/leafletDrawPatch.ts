/**
 * leaflet-draw 1.0.4 运行时补丁
 *
 * 修复官方 bug：L.GeometryUtil.readableArea 中 `type` 变量未用 var 声明
 * （源码 `type = typeof isMetric;`）。非严格模式（<script> 引入）下无症状，
 * 但在 ESM/严格模式（Vite）下每次拖拽绘制更新 tooltip 时抛出
 * "ReferenceError: type is not defined"，中断 _onMouseMove 后续的形状更新，
 * 导致矩形/圆形绘制停在起点附近（极小图形）。
 *
 * 修复方式：重写公制分支（声明变量、保持与原实现一致的输出格式），
 * 非公制分支无此 bug，委托原实现。
 */
import L from 'leaflet';
import 'leaflet-draw';

interface GeometryUtilLike {
  readableArea: (area: number, isMetric: unknown, precision?: unknown) => string;
  formattedNumber: (n: number, precision: number) => string;
  __readableAreaPatched?: boolean;
}

const GeometryUtil = (L as unknown as { GeometryUtil?: GeometryUtilLike }).GeometryUtil;

if (GeometryUtil && typeof GeometryUtil.readableArea === 'function' && !GeometryUtil.__readableAreaPatched) {
  const originalReadableArea = GeometryUtil.readableArea;
  const formattedNumber = GeometryUtil.formattedNumber;
  // 与 leaflet-draw 内部 defaultPrecision 一致
  const defaultPrecision: Record<string, number> = { km: 2, ha: 2, m: 0, mi: 2, ac: 2, yd: 0, ft: 0, nm: 2 };

  GeometryUtil.readableArea = function patchedReadableArea(
    this: unknown,
    area: number,
    isMetric: unknown,
    precision?: unknown
  ): string {
    if (isMetric) {
      const prec = L.Util.extend({}, defaultPrecision, precision) as Record<string, number>;
      let units: unknown[] = ['ha', 'm'];
      const metricType = typeof isMetric;
      if (metricType === 'string') {
        units = [isMetric as unknown as string];
      } else if (metricType !== 'boolean') {
        units = isMetric as unknown[];
      }

      if (area >= 1000000 && units.indexOf('km') !== -1) {
        return formattedNumber(area * 0.000001, prec.km) + ' km²';
      } else if (area >= 10000 && units.indexOf('ha') !== -1) {
        return formattedNumber(area * 0.0001, prec.ha) + ' ha';
      } else {
        return formattedNumber(area, prec.m) + ' m²';
      }
    }
    // 非公制分支原实现正常，委托原函数（保持 this 无关，原实现不依赖 this 外部状态）
    return originalReadableArea(area, isMetric, precision);
  } as GeometryUtilLike['readableArea'];

  GeometryUtil.__readableAreaPatched = true;
}
