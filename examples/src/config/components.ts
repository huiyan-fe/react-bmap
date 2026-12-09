export interface ComponentMeta {
  id: string;
  name: string;
  category: string;
  description: string;
  /** 传 false 表示不受版本能力矩阵约束（如 Provider 这类非 SDK 能力的组件） */
  capability?: false;
}

export const COMPONENTS: ComponentMeta[] = [
  // Map
  { id: 'bmap-provider', name: 'BMapProvider', category: 'Map', description: 'JSAPI 加载与 driver 注入', capability: false },
  { id: 'map', name: 'Map', category: 'Map', description: '地图容器' },

  // Overlay (21)
  { id: 'marker', name: 'Marker', category: 'Overlay', description: '点标注' },
  { id: 'label', name: 'Label', category: 'Overlay', description: '文本标注' },
  { id: 'polyline', name: 'Polyline', category: 'Overlay', description: '折线' },
  { id: 'polygon', name: 'Polygon', category: 'Overlay', description: '多边形' },
  { id: 'circle', name: 'Circle', category: 'Overlay', description: '圆形' },
  { id: 'rectangle', name: 'Rectangle', category: 'Overlay', description: '矩形' },
  { id: 'bezier-curve', name: 'BezierCurve', category: 'Overlay', description: '贝塞尔曲线' },
  { id: 'prism', name: 'Prism', category: 'Overlay', description: '棱柱（3D）' },
  { id: 'ground-overlay', name: 'GroundOverlay', category: 'Overlay', description: '地面叠加层' },
  { id: 'ground-point', name: 'GroundPoint', category: 'Overlay', description: '地面点（3D）' },
  { id: 'point-collection', name: 'PointCollection', category: 'Overlay', description: '点集合' },
  { id: 'info-window', name: 'InfoWindow', category: 'Overlay', description: '信息窗口' },
  { id: 'symbol', name: 'Symbol', category: 'Overlay', description: '符号' },
  { id: 'icon', name: 'Icon', category: 'Overlay', description: '图标' },
  { id: 'icon-sequence', name: 'IconSequence', category: 'Overlay', description: '图标序列' },
  { id: 'custom-overlay', name: 'CustomOverlay', category: 'Overlay', description: '自定义覆盖物' },
  { id: 'marker-3d', name: 'Marker3D', category: 'Overlay', description: '3D 标注' },
  { id: 'map-mask', name: 'MapMask', category: 'Overlay', description: '地图遮罩' },
  { id: 'simple-info-window', name: 'SimpleInfoWindow', category: 'Overlay', description: '简单信息窗口' },
  { id: 'place-detail-overlay', name: 'PlaceDetail', category: 'Overlay', description: '地点详情' },
  { id: 'raw-overlay', name: 'RawOverlay', category: 'Overlay', description: '挂载任意继承 BMap.Overlay 的原生实例，库统一管理 add/removeOverlay 生命周期（逃生舱），2.0.2 新增', capability: false },

  // Control (11)
  { id: 'navigation-control', name: 'NavigationControl', category: 'Control', description: '缩放平移控件' },
  { id: 'navigation-control-3d', name: 'NavigationControl3D', category: 'Control', description: '3D 缩放控件' },
  { id: 'scale-control', name: 'ScaleControl', category: 'Control', description: '比例尺控件' },
  { id: 'overview-map-control', name: 'OverviewMapControl', category: 'Control', description: '缩略图控件' },
  { id: 'map-type-control', name: 'MapTypeControl', category: 'Control', description: '地图类型控件' },
  { id: 'copyright-control', name: 'CopyrightControl', category: 'Control', description: '版权控件' },
  { id: 'geolocation-control', name: 'GeolocationControl', category: 'Control', description: '定位控件' },
  { id: 'panorama-control', name: 'PanoramaControl', category: 'Control', description: '全景控件' },
  { id: 'zoom-control', name: 'ZoomControl', category: 'Control', description: '缩放控件（4.0+）' },
  { id: 'city-list-control', name: 'CityListControl', category: 'Control', description: '城市列表控件' },
  { id: 'custom-control', name: 'CustomControl', category: 'Control', description: '自定义控件（挂载任意 DOM/React 内容），2.0.2 新增', capability: false },
  { id: 'raw-control', name: 'RawControl', category: 'Control', description: '挂载任意继承 BMap.Control 的原生实例，库统一管理 add/removeControl 生命周期（逃生舱），2.0.2 新增', capability: false },

  // Layer (14)
  { id: 'geojson-layer', name: 'GeoJSONLayer', category: 'Layer', description: 'GeoJSON 图层' },
  { id: 'district-layer', name: 'DistrictLayer', category: 'Layer', description: '行政区图层' },
  { id: 'traffic-layer', name: 'TrafficLayer', category: 'Layer', description: '交通路况图层' },
  { id: 'fill-layer', name: 'FillLayer', category: 'Layer', description: '填充图层' },
  { id: 'dom-layer', name: 'DOMLayer', category: 'Layer', description: 'DOM 图层' },
  { id: 'line-layer', name: 'LineLayer', category: 'Layer', description: '线图层（支持 data 渲染 + 运行时改样式）' },
  { id: 'point-icon-layer', name: 'PointIconLayer', category: 'Layer', description: '图标点图层' },
  { id: 'point-shape-layer', name: 'PointShapeLayer', category: 'Layer', description: '图形点图层' },
  { id: 'panorama-coverage-layer', name: 'PanoramaCoverageLayer', category: 'Layer', description: '全景覆盖图层' },
  { id: 'three-layer', name: 'ThreeLayer', category: 'Layer', description: 'three.js 图层（4.0+，three.js 需宿主自备并挂到 window.THREE）' },
  // 数据可视化图层（4.0+ Visualization，2.1.0 新增）
  { id: 'heatmap-layer', name: 'HeatmapLayer', category: 'Layer', description: '热力图图层（4.0+，2.1.0 新增）' },
  { id: 'cluster-layer', name: 'ClusterLayer', category: 'Layer', description: '聚合图层（4.0+，2.1.0 新增）' },
  { id: 'point-layer', name: 'PointLayer', category: 'Layer', description: '点图层（4.0+，2.1.0 新增）' },
  { id: 'polyline-layer', name: 'PolylineLayer', category: 'Layer', description: '折线图层（4.0+，2.1.0 新增）' },
  { id: 'polygon-layer', name: 'PolygonLayer', category: 'Layer', description: '面图层（4.0+，2.1.0 新增）' },
  { id: 'text-layer', name: 'TextLayer', category: 'Layer', description: '文本图层（4.0+，2.1.0 新增）' },
  { id: 'bar-layer', name: 'BarLayer', category: 'Layer', description: '柱状图层（4.0+，2.1.0 新增）' },
  { id: 'fly-line-layer', name: 'FlyLineLayer', category: 'Layer', description: '飞线图层（4.0+，2.1.0 新增）' },
  { id: 'track-line', name: 'TrackLine', category: 'Layer', description: '轨迹线图层（4.0+，含播放控制 ref，2.1.0 新增）' },
  { id: 'threejs-layer', name: 'ThreejsLayer', category: 'Layer', description: 'three.js 接入图层（4.0+，three.js 需宿主挂 window.THREE，2.1.0 新增）' },
  { id: 'deckgl-layer', name: 'DeckglLayer', category: 'Layer', description: 'deck.gl 接入图层（4.0+，deck 需宿主挂 window.deck，2.1.0 新增）' },
  { id: 'webgl-custom-layer', name: 'WebGLCustomLayer', category: 'Layer', description: '自写 WebGL 图层（4.0+，2.1.0 新增）' },

  // Service (15)
  { id: 'local-search', name: 'useLocalSearch', category: 'Service', description: '本地搜索' },
  { id: 'geocoder', name: 'useGeocoder', category: 'Service', description: '地理编码' },
  { id: 'driving-route', name: 'useDrivingRoute', category: 'Service', description: '驾车路线' },
  { id: 'walking-route', name: 'useWalkingRoute', category: 'Service', description: '步行路线' },
  { id: 'riding-route', name: 'useRidingRoute', category: 'Service', description: '骑行路线' },
  { id: 'e-bike-route', name: 'useEBikeRoute', category: 'Service', description: '电动车路线（4.0+，2.1.0 新增）' },
  { id: 'transit-route', name: 'useTransitRoute', category: 'Service', description: '公交路线' },
  { id: 'bus-line-search', name: 'useBusLineSearch', category: 'Service', description: '公交线路查询' },
  { id: 'autocomplete', name: 'useAutocomplete', category: 'Service', description: '输入提示' },
  { id: 'boundary', name: 'useBoundary', category: 'Service', description: '行政区划' },
  { id: 'geolocation', name: 'useGeolocation', category: 'Service', description: '定位' },
  { id: 'local-city', name: 'useLocalCity', category: 'Service', description: '城市查询' },
  { id: 'place-detail', name: 'usePlaceDetail', category: 'Service', description: '地点详情' },
  { id: 'convertor', name: 'useConvertor', category: 'Service', description: '坐标转换' },
  { id: 'panorama-service', name: 'usePanoramaService', category: 'Service', description: '全景服务' },
  { id: 'truck-route', name: 'useTruckRoute', category: 'Service', description: '货车路线' },

  // Other (2)
  { id: 'context-menu', name: 'ContextMenu', category: 'Other', description: '右键菜单' },
  { id: 'panorama', name: 'Panorama', category: 'Other', description: '全景地图' },
  // { id: 'place-detail-panel', name: 'PlaceDetailPanel', category: 'Other', description: '地点详情面板' },

  // Hook (8) —— 均为 React Hook，不受版本能力矩阵约束，故统一 capability: false
  // useMapRef / useDriver / useMap 三者分工见各自页面说明，日常操作地图只需要 useMapRef
  { id: 'use-map', name: 'useMap', category: 'Hook', description: '拿地图句柄；唯一能取到原生地图实例（map.raw）的逃生口，日常操作请用 useMapRef', capability: false },
  { id: 'use-map-ready', name: 'useMapReady', category: 'Hook', description: '在 <Map> 内当哨兵，地图就绪后回调把 handle 上提到外层，供 service hook 用（2.0.2 新增）', capability: false },
  { id: 'use-driver', name: 'useDriver', category: 'Hook', description: '拿当前版本的 driver：做版本/能力分支，或用 rawSDK 取原生命名空间', capability: false },
  { id: 'use-map-ref', name: 'useMapRef', category: 'Hook', description: '命令式操作地图；已转发 driver 的全量方法，是日常首选', capability: false },
  { id: 'use-capabilities', name: 'useCapabilities', category: 'Hook', description: '读取能力集合', capability: false },
  { id: 'use-map-event', name: 'useMapEvent', category: 'Hook', description: '订阅地图原生事件', capability: false },
  { id: 'use-map-status', name: 'useMapStatus', category: 'Hook', description: '订阅地图状态快照', capability: false },
  { id: 'use-symbol', name: 'useSymbol', category: 'Hook', description: '创建 Symbol 值对象', capability: false },
  { id: 'use-icon', name: 'useIcon', category: 'Hook', description: '创建 Icon 值对象', capability: false },
];

export const CATEGORIES = ['Map', 'Overlay', 'Control', 'Layer', 'Service', 'Other', 'Hook'] as const;
