/**
 * 布局小窗口：内嵌附图地图
 *
 * 独立于主地图实例的第二张 Leaflet 地图，拥有自己的中心、缩放级别与图层显示，
 * 可在地图内单独平移/缩放。视图变化通过 onViewChange 回传，由布局小窗口的
 * 独立存储键持久化，不参与主布局配置。
 */
import { useEffect, useRef } from 'react';
import L from 'leaflet';
import type { FeatureCollection } from 'geojson';
import type { Layer, Symbol } from '../../types';
import { getSymbolForGeometry } from '../../types';
import {
  DEFAULT_BASEMAP_ID,
  applyToken,
  getBasemapById,
  getLabelLayerById,
} from '../../utils/basemaps';
import { renderDEMToImage } from '../../utils/demRenderer';
import {
  FastLineCanvasLayer,
  isLargeLineFeatureSet,
  toFastLineStyle,
} from '../FastLineCanvasLayer';

export interface InsetMapProps {
  layers: Layer[];
  /** null = 跟随图层自身 visible；数组 = 小窗口独立勾选的图层 id */
  visibleLayerIds: string[] | null;
  center: [number, number];
  zoom: number;
  basemapId?: string;
  basemapVisible?: boolean;
  tiandituToken?: string;
  onViewChange: (center: [number, number], zoom: number) => void;
}

function pathStyle(sym: Symbol, layerOpacity: number): L.PathOptions {
  if (sym.type === 'line') {
    return {
      color: sym.color,
      weight: sym.width,
      opacity: sym.opacity * layerOpacity,
      dashArray: sym.dashArray,
    };
  }
  if (sym.type === 'fill') {
    return {
      color: sym.outlineColor,
      weight: sym.outlineWidth,
      opacity: (sym.outlineOpacity ?? 1) * layerOpacity,
      fillColor: sym.fillColor,
      fillOpacity: sym.fillOpacity * layerOpacity,
      dashArray: sym.outlineStyle === 'dashed' ? '6,4' : sym.outlineStyle === 'dotted' ? '1,3' : undefined,
    };
  }
  return {};
}

function markerOptions(sym: Symbol, layerOpacity: number): L.CircleMarkerOptions {
  if (sym.type === 'marker') {
    return {
      radius: Math.max(3, sym.size / 2),
      color: sym.outlineColor,
      weight: Math.max(0.5, sym.outlineWidth),
      opacity: sym.opacity * layerOpacity,
      fillColor: sym.color,
      fillOpacity: sym.opacity * layerOpacity,
    };
  }
  return { radius: 4, color: '#3388ff', weight: 1, fillColor: '#3388ff', fillOpacity: 0.85 };
}

function boundsOf(layer: Layer): L.LatLngBounds | null {
  if (layer.bounds) {
    return L.latLngBounds([
      [layer.bounds.south, layer.bounds.west],
      [layer.bounds.north, layer.bounds.east],
    ]);
  }
  if (layer.demData?.bbox) {
    const bbox = layer.demData.bbox;
    return L.latLngBounds([
      [bbox[1], bbox[0]],
      [bbox[3], bbox[2]],
    ]);
  }
  return null;
}

export function InsetMap({
  layers,
  visibleLayerIds,
  center,
  zoom,
  basemapId,
  basemapVisible = true,
  tiandituToken,
  onViewChange,
}: InsetMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const basemapLayerRef = useRef<L.TileLayer | null>(null);
  const labelsLayerRef = useRef<L.TileLayer | null>(null);
  const fastLineLayersRef = useRef<FastLineCanvasLayer[]>([]);
  const onViewChangeRef = useRef(onViewChange);
  onViewChangeRef.current = onViewChange;

  // 初始化独立地图（只执行一次）
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const map = L.map(el, {
      center,
      zoom,
      zoomControl: true,
      attributionControl: false,
      // 附图同样自由缩放，不吸附整级
      zoomSnap: 0,
      preferCanvas: false,
    });
    mapRef.current = map;
    layerGroupRef.current = L.layerGroup().addTo(map);
    // 缩放控件属于交互 UI，不进入打印 / PNG 导出
    const controls = el.querySelector('.leaflet-control-container');
    controls?.setAttribute('data-html2canvas-ignore', 'true');
    controls?.classList.add('no-print');

    let lastEmit = '';
    const emit = () => {
      const c = map.getCenter();
      const key = `${c.lat},${c.lng},${map.getZoom()}`;
      if (key === lastEmit) return;
      lastEmit = key;
      onViewChangeRef.current([c.lat, c.lng], map.getZoom());
    };
    map.on('moveend zoomend', emit);

    const ro = new ResizeObserver(() => map.invalidateSize({ animate: false }));
    ro.observe(el);
    const timer = window.setTimeout(() => map.invalidateSize({ animate: false }), 80);

    return () => {
      window.clearTimeout(timer);
      ro.disconnect();
      map.off('moveend zoomend', emit);
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      basemapLayerRef.current = null;
      labelsLayerRef.current = null;
    };
    // 初始中心/缩放只用于首帧，后续由下方 effect 同步
  }, []);

  // 外部恢复的中心 / 缩放同步到附图（用户自己平移缩放时两者相等，不会回跳）
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const c = map.getCenter();
    const distance = Math.abs(c.lat - center[0]) + Math.abs(c.lng - center[1]);
    if (distance > 1e-7 || Math.abs(map.getZoom() - zoom) > 1e-6) {
      map.setView(center, zoom, { animate: false });
    }
  }, [center, zoom]);

  // 底图与注记：跟随主界面当前底图，但仅在附图内部渲染
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (basemapLayerRef.current) {
      map.removeLayer(basemapLayerRef.current);
      basemapLayerRef.current = null;
    }
    if (labelsLayerRef.current) {
      map.removeLayer(labelsLayerRef.current);
      labelsLayerRef.current = null;
    }
    if (!basemapVisible) return;
    const basemap = getBasemapById(basemapId || DEFAULT_BASEMAP_ID) || getBasemapById(DEFAULT_BASEMAP_ID);
    if (!basemap || basemap.id === 'none') return;
    const token = tiandituToken || '';
    const tile = L.tileLayer(applyToken(basemap.url, token), {
      attribution: basemap.attribution,
      maxZoom: basemap.maxZoom ?? 19,
      minZoom: basemap.minZoom ?? 0,
      subdomains: basemap.subdomains || 'abc',
      tileSize: basemap.tileSize ?? 256,
      noWrap: true,
      keepBuffer: 2,
      updateWhenIdle: true,
      updateWhenZooming: false,
    });
    tile.addTo(map);
    tile.bringToBack();
    basemapLayerRef.current = tile;

    if (basemap.needsLabels && basemap.labelsLayerId) {
      const labelSrc = getLabelLayerById(basemap.labelsLayerId);
      if (labelSrc) {
        const labels = L.tileLayer(applyToken(labelSrc.url, token), {
          attribution: labelSrc.attribution,
          maxZoom: labelSrc.maxZoom ?? 19,
          subdomains: labelSrc.subdomains || 'abc',
          noWrap: true,
          pane: 'overlayPane',
        });
        labels.addTo(map);
        labelsLayerRef.current = labels;
      }
    }
  }, [basemapId, basemapVisible, tiandituToken]);

  // 业务图层：矢量 / 栅格 / DEM，按小窗口自己的可见清单渲染
  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;
    group.clearLayers();
    for (const fast of fastLineLayersRef.current) {
      if (map.hasLayer(fast)) map.removeLayer(fast);
    }
    fastLineLayersRef.current = [];
    const allowed = visibleLayerIds ? new Set(visibleLayerIds) : null;
    if (!map.getPane('inset-raster-pane')) {
      const pane = map.createPane('inset-raster-pane');
      pane.style.zIndex = '250';
    }

    layers.forEach((layer) => {
      const show = allowed ? allowed.has(layer.id) : layer.visible;
      if (!show) return;

      if (layer.type === 'vector') {
        const features = layer.features || [];
        if (features.length === 0) return;
        // 大要素线图层（等高线等）用高性能 Canvas 路径，避免附图里也逐要素建层卡顿
        if (isLargeLineFeatureSet(features)) {
          const fast = new FastLineCanvasLayer(features, {
            layerId: layer.id,
            styleOf: (feature) =>
              toFastLineStyle(
                pathStyle(getSymbolForGeometry(layer.symbol, feature.geometry.type), layer.opacity)
              ),
          });
          map.addLayer(fast);
          fastLineLayersRef.current.push(fast);
          return;
        }
        const collection: FeatureCollection = { type: 'FeatureCollection', features };
        const geo = L.geoJSON(collection, {
          style: (feature) => {
            const sym = getSymbolForGeometry(layer.symbol, feature?.geometry?.type);
            return pathStyle(sym, layer.opacity);
          },
          pointToLayer: (feature, latlng) => {
            const sym = getSymbolForGeometry(layer.symbol, feature.geometry.type);
            return L.circleMarker(latlng, markerOptions(sym, layer.opacity));
          },
        });
        group.addLayer(geo);
        return;
      }

      if (layer.type === 'raster' || layer.type === 'dem') {
        const bounds = boundsOf(layer);
        if (!bounds) return;
        let url = layer.rasterUrl || '';
        if (!url && layer.type === 'dem' && layer.demData) {
          try {
            url = renderDEMToImage(layer.demData, {
              style: layer.demRenderOptions?.style || 'composite',
              colorScheme: layer.demRenderOptions?.colorScheme || 'terrain',
              previewMaxSize: 1024,
              ...layer.demRenderOptions,
            });
          } catch {
            return;
          }
        }
        if (!url) return;
        const overlay = L.imageOverlay(url, bounds, {
          opacity: layer.opacity,
          pane: 'inset-raster-pane',
        });
        group.addLayer(overlay);
      }
    });

    return () => {
      for (const fast of fastLineLayersRef.current) {
        if (map.hasLayer(fast)) map.removeLayer(fast);
      }
      fastLineLayersRef.current = [];
    };
  }, [layers, visibleLayerIds]);

  return <div ref={containerRef} style={{ width: '100%', height: '100%' }} />;
}

export default InsetMap;
