import 'leaflet';

// 扩展 leaflet 的命名空间
declare module 'leaflet' {
  namespace DrawEvents {
    interface Created extends L.LeafletEvent {
      layer: L.Layer;
      layerType: string;
    }

    interface Edited extends L.LeafletEvent {
      layers: L.LayerGroup;
    }

    interface Deleted extends L.LeafletEvent {
      layers: L.LayerGroup;
    }
  }

  interface ControlDrawOptions {
    position?: ControlPosition;
    draw?: DrawOptions | false;
    edit?: EditOptions;
  }

  interface DrawOptions {
    polyline?: L.PolylineOptions | false;
    polygon?: L.PolygonOptions | false;
    rectangle?: L.RectangleOptions | false;
    circle?: L.CircleOptions | false;
    marker?: L.MarkerOptions | false;
    circlemarker?: L.CircleMarkerOptions | false;
  }

  interface EditOptions {
    featureGroup: L.FeatureGroup;
    remove?: boolean;
    edit?: boolean;
  }

  namespace Control {
    class Draw extends Control {
      constructor(options?: ControlDrawOptions);
    }
  }
}

// shpjs 模块声明
declare module 'shpjs' {
  interface ShpResult {
    type: string;
    features: any[];
  }
  function shp(buffer: ArrayBuffer): Promise<ShpResult>;
  namespace shp {
    function combine(geojson: any): any;
    function parseZip(buffer: ArrayBuffer): Promise<ShpResult>;
  }
  export = shp;
}

// topojson-client 模块声明
declare module 'topojson-client' {
  export function feature(topology: any, obj: any): any;
  export function mesh(topology: any, obj: any, filter?: (a: any, b: any) => boolean): any;
  export function neighbors(arcs: any[][]): number[][];
  export function bbox(topology: any): [number, number, number, number];
}

// georaster 模块声明
declare module 'georaster' {
  interface GeoRaster {
    width: number;
    height: number;
    xmin: number;
    xmax: number;
    ymin: number;
    ymax: number;
    noDataValue: number | null;
    projection: number;
    values: number[][][];
    pixelWidth: number;
    pixelHeight: number;
  }

  export function parse(url: string | ArrayBuffer | Blob): Promise<GeoRaster>;
  export function parseGeoraster(data: ArrayBuffer): Promise<GeoRaster>;
}
