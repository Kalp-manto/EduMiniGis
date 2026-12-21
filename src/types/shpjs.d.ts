declare module 'shpjs' {
  import type { FeatureCollection } from 'geojson';
  
  // shpjs 的实际导出结构
  interface ShpjsModule {
    default: (buffer: ArrayBuffer) => Promise<FeatureCollection>;
    combine(geojson: any): Promise<FeatureCollection>;
    parseZip(buffer: ArrayBuffer): Promise<any>;
    parseShp(shp: ArrayBuffer, shx?: ArrayBuffer): Promise<FeatureCollection>;
    parseDbf(dbf: ArrayBuffer): Promise<any>;
  }
  
  // 导出这些方法
  export function combine(geojson: any): Promise<FeatureCollection>;
  export function parseZip(buffer: ArrayBuffer): Promise<any>;
  export function parseShp(shp: ArrayBuffer, shx?: ArrayBuffer): Promise<FeatureCollection>;
  export function parseDbf(dbf: ArrayBuffer): Promise<any>;
  
  // 默认导出
  const shpjs: (buffer: ArrayBuffer) => Promise<FeatureCollection>;
  export default shpjs;
}

declare module 'topojson-client' {
  export function feature(topology: any, object: any): import('geojson').FeatureCollection;
}