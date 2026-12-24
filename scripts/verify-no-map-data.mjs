#!/usr/bin/env node
/**
 * 地图数据门禁：
 * 1. 扫描仓库内 .geojson/.tif/.tiff/.shp/.topojson/.asc（含未跟踪但未忽略的候选文件）；
 * 2. 白名单严格限定为当前 31 个情景教学数据文件（多一个、少一个都失败）；
 * 3. 文件路径或 GeoJSON 内容命中 cn_province / cn_city / admin_index / datav.aliyun / GeoAtlas 直接失败；
 * 4. GeoJSON 逐要素 bbox、GeoTIFF 逐图像 bbox 的经纬度跨度 > 6° 判失败；读取失败同样报错退出，不跳过。
 *
 * 6° 阈值核对依据：当前 31 个情景文件中，GeoJSON 单要素最大跨度约 0.8403°（建德研究区），
 * GeoTIFF 最大跨度约 0.8403°×0.7203°（建德 DEM），均远小于 6°；而全国（约 50°+ 跨度）或
 * 省级行政区（多数省/自治区经度或纬度跨度 > 6°）会被稳定拦截，同时为局地多段河道留足余量。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fromFile } from 'geotiff';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SPATIAL_EXTS = new Set(['.geojson', '.tif', '.tiff', '.shp', '.topojson', '.asc']);
const TEXT_EXTS = new Set(['.geojson', '.topojson', '.asc']);
const MAX_SPAN_DEG = 6;
const FORBIDDEN_PATTERNS = [
  { label: 'cn_province', re: /cn_province/i },
  { label: 'cn_city', re: /cn_city/i },
  { label: 'admin_index', re: /admin_index/i },
  { label: 'datav.aliyun', re: /datav\.aliyun/i },
  { label: 'GeoAtlas', re: /GeoAtlas/i },
];

const WHITELIST = [
  'public/demo-data/dem_hangzhou_tianmu.tif',
  'public/demo-data/jiande_dem_30m.tif',
  'public/demo-data/jiande_dem_tonglu.tif',
  'public/demo-data/jiande_facilities.geojson',
  'public/demo-data/jiande_landcover_2020.tif',
  'public/demo-data/jiande_leak_sites.geojson',
  'public/demo-data/jiande_river_main.geojson',
  'public/demo-data/jiande_settlements.geojson',
  'public/demo-data/jiande_study_area.geojson',
  'public/demo-data/leshan_admin.geojson',
  'public/demo-data/leshan_dem_30m.tif',
  'public/demo-data/leshan_flood_ref_points.geojson',
  'public/demo-data/leshan_landcover_2020.tif',
  'public/demo-data/leshan_residential.geojson',
  'public/demo-data/leshan_river_main.geojson',
  'public/demo-data/leshan_roads.geojson',
  'public/demo-data/leshan_settlements.geojson',
  'public/demo-data/leshan_study_area.geojson',
  'public/demo-data/tianmu_landuse_2020.tif',
  'public/demo-data/tianmu_soil_texture_sim.tif',
  'public/demo-data/tianmu_soil_type_real.tif',
  'public/demo-data/tianmu_soil_type_sim.tif',
  'public/demo-data/tianmu_study_area.geojson',
  'public/demo-data/wujiaochang_competitors.geojson',
  'public/demo-data/wujiaochang_demand.geojson',
  'public/demo-data/wujiaochang_metro.geojson',
  'public/demo-data/wujiaochang_parcels.geojson',
  'public/demo-data/wujiaochang_residential.geojson',
  'public/demo-data/wujiaochang_restricted.geojson',
  'public/demo-data/wujiaochang_roads.geojson',
  'public/demo-data/wujiaochang_study_area.geojson',
].sort();

const whitelistSet = new Set(WHITELIST);

function listSpatialFiles() {
  try {
    const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    });
    return out
      .split('\0')
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => p.replaceAll('\\', '/'))
      .filter((p) => SPATIAL_EXTS.has(path.extname(p).toLowerCase()))
      .sort();
  } catch (err) {
    throw new Error(`无法通过 git ls-files 枚举仓库文件：${err instanceof Error ? err.message : String(err)}`);
  }
}

function findForbidden(text) {
  return FORBIDDEN_PATTERNS.filter((p) => p.re.test(text)).map((p) => p.label);
}

/** 递归展开几何坐标（支持 GeometryCollection），返回 [[x, y], ...] */
function geometryPoints(geometry, out = []) {
  if (!geometry || typeof geometry !== 'object') return out;
  if (geometry.type === 'GeometryCollection') {
    for (const g of geometry.geometries ?? []) geometryPoints(g, out);
    return out;
  }
  const walk = (coords) => {
    if (!Array.isArray(coords) || coords.length === 0) return;
    if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
      out.push([coords[0], coords[1]]);
      return;
    }
    for (const child of coords) walk(child);
  };
  walk(geometry.coordinates);
  return out;
}

function bboxOfPoints(points) {
  if (!points.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return { invalidCoord: true };
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY, spanX: maxX - minX, spanY: maxY - minY };
}

function checkBbox(bbox, label, errors) {
  if (!bbox) {
    errors.push(`${label}：未找到有效坐标`);
    return null;
  }
  if (bbox.invalidCoord) {
    errors.push(`${label}：包含非有限数值坐标`);
    return null;
  }
  if (bbox.minX < -180 || bbox.maxX > 180 || bbox.minY < -90 || bbox.maxY > 90) {
    errors.push(`${label}：坐标范围超出经纬度 [-180,180]/[-90,90]，疑似投影坐标而非 EPSG:4326`);
  }
  if (bbox.spanX > MAX_SPAN_DEG || bbox.spanY > MAX_SPAN_DEG) {
    errors.push(
      `${label}：经纬度跨度 ${bbox.spanX.toFixed(4)}°×${bbox.spanY.toFixed(4)}° 超过 ${MAX_SPAN_DEG}°（全国/省级尺度嫌疑）`,
    );
  }
  return bbox;
}

async function inspectFile(rel) {
  const abs = path.join(ROOT, rel);
  const ext = path.extname(rel).toLowerCase();
  const errors = [];
  let info = '';

  const pathHits = findForbidden(rel);
  if (pathHits.length) errors.push(`文件路径命中禁用标记：${pathHits.join(', ')}`);

  let raw = null;
  if (ext === '.geojson' || TEXT_EXTS.has(ext)) {
    raw = fs.readFileSync(abs, 'utf8');
    if (raw.startsWith('version https://git-lfs')) {
      errors.push('文件是未拉取内容的 Git LFS 指针，无法验证真实数据');
      return { rel, info, errors };
    }
    const contentHits = findForbidden(raw);
    if (contentHits.length) errors.push(`文件内容命中禁用标记：${contentHits.join(', ')}`);
  }

  if (ext === '.geojson') {
    const json = JSON.parse(raw);
    let features;
    if (json.type === 'FeatureCollection' && Array.isArray(json.features)) {
      features = json.features;
    } else if (json.type === 'Feature') {
      features = [json];
    } else if (typeof json.type === 'string') {
      features = [{ type: 'Feature', geometry: json }];
    } else {
      throw new Error('GeoJSON 顶层类型无法识别');
    }
    let maxSpanX = 0;
    let maxSpanY = 0;
    features.forEach((feature, i) => {
      const bbox = bboxOfPoints(geometryPoints(feature?.geometry));
      const checked = checkBbox(bbox, `要素 #${i}${feature?.id != null ? `(${feature.id})` : ''}`, errors);
      if (checked) {
        maxSpanX = Math.max(maxSpanX, checked.spanX);
        maxSpanY = Math.max(maxSpanY, checked.spanY);
      }
    });
    info = `GeoJSON ${features.length} 要素，单要素最大跨度 ${maxSpanX.toFixed(4)}°×${maxSpanY.toFixed(4)}°`;
  } else if (ext === '.tif' || ext === '.tiff') {
    // 使用项目现有依赖 geotiff 读取尺寸与 bbox；任何读取异常都向上抛出让门禁失败。
    const tiff = await fromFile(abs);
    const count = await tiff.getImageCount();
    if (!count) throw new Error('GeoTIFF 图像数量为 0');
    let maxSpanX = 0;
    let maxSpanY = 0;
    let dims = '';
    for (let i = 0; i < count; i++) {
      const image = await tiff.getImage(i);
      dims = `${image.getWidth()}×${image.getHeight()}`;
      const box = image.getBoundingBox();
      if (!Array.isArray(box) || box.length < 4) {
        errors.push(`图像 #${i} getBoundingBox() 返回无效值`);
        continue;
      }
      const checked = checkBbox(
        { minX: box[0], minY: box[1], maxX: box[2], maxY: box[3], spanX: box[2] - box[0], spanY: box[3] - box[1] },
        `图像 #${i}`,
        errors,
      );
      if (checked) {
        maxSpanX = Math.max(maxSpanX, checked.spanX);
        maxSpanY = Math.max(maxSpanY, checked.spanY);
      }
    }
    info = `GeoTIFF ${count} 图像（${dims}），bbox 最大跨度 ${maxSpanX.toFixed(4)}°×${maxSpanY.toFixed(4)}°`;
  } else {
    info = `${ext} 文件`;
  }

  return { rel, info, errors };
}

async function main() {
  console.log('=== 地图数据门禁：开始扫描 ===');
  const found = listSpatialFiles();
  const failures = [];

  const extra = found.filter((p) => !whitelistSet.has(p));
  const missing = WHITELIST.filter((p) => !found.includes(p));
  if (extra.length) {
    for (const p of extra) failures.push(`非白名单空间数据文件：${p}`);
  }
  if (missing.length) {
    for (const p of missing) failures.push(`白名单文件缺失（或未被 git 跟踪/未被枚举到）：${p}`);
  }

  // 清单登记校验：sample-manifest.json 中的空间数据 URL 必须恰好对应这 31 个白名单文件。
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/demo-data/sample-manifest.json'), 'utf8'));
    const manifestSpatial = (manifest.datasets ?? [])
      .map((d) => String(d.url ?? '').replace(/^\//, ''))
      .map((u) => (u.startsWith('demo-data/') ? `public/${u}` : u))
      .filter((u) => SPATIAL_EXTS.has(path.extname(u).toLowerCase()))
      .sort();
    const sameSet =
      manifestSpatial.length === WHITELIST.length &&
      manifestSpatial.every((u, i) => u === WHITELIST[i]);
    if (!sameSet) {
      failures.push(`sample-manifest.json 空间数据条目（${manifestSpatial.length}）与 31 个白名单不一致`);
    } else {
      console.log(`清单核对：sample-manifest.json 空间数据 ${manifestSpatial.length} 条，与白名单完全一致。`);
    }
  } catch (err) {
    failures.push(`读取 sample-manifest.json 失败：${err instanceof Error ? err.message : String(err)}`);
  }

  let passCount = 0;
  for (const rel of found) {
    try {
      const result = await inspectFile(rel);
      if (result.errors.length) {
        failures.push(...result.errors.map((e) => `${rel} -> ${e}`));
        console.log(`[FAIL] ${rel}  ${result.info}`);
        for (const e of result.errors) console.log(`       原因：${e}`);
      } else {
        passCount++;
        console.log(`[PASS] ${rel}  ${result.info}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      failures.push(`${rel} -> 读取或解析失败：${msg}`);
      console.log(`[FAIL] ${rel}  读取或解析失败：${msg}`);
    }
  }

  console.log('=== 地图数据门禁：判定结果 ===');
  console.log(`扫描到空间数据文件 ${found.length} 个；白名单 ${WHITELIST.length} 个；单文件校验通过 ${passCount} 个。`);
  console.log(`阈值：单要素 / 栅格 bbox 经纬度跨度 ≤ ${MAX_SPAN_DEG}°；禁用标记：cn_province, cn_city, admin_index, datav.aliyun, GeoAtlas。`);
  if (failures.length) {
    console.error(`判定：FAIL（${failures.length} 项问题）`);
    for (const f of failures) console.error(` - ${f}`);
    process.exitCode = 1;
  } else {
    console.log('判定：PASS（全部空间数据均为白名单局地情景数据，未检出行政边界或全国/省级尺度文件）');
  }
}

main().catch((err) => {
  console.error('地图数据门禁执行异常：', err);
  process.exitCode = 1;
});
