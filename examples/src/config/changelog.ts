/**
 * examples 首页「更新日志」数据。
 * 版本内容取自 git tag 历史（v2.0.1 / v2.0.2）与 v2.0.2 之后累积的待发布改动。
 * 发版时把顶部「未发布」改成正式版本号 + 日期即可。
 */
export interface ChangelogEntry {
  version: string;
  date?: string;
  changes: string[];
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: '2.3.0',
    date: '2026-12-21',
    changes: [
      'perf(pkg)：dist 改为按源码模块输出（preserveModules），打包工具可以摇掉未使用的组件；只用 BMapProvider + Map 的项目首屏代码从约 180 KB 降到约 27 KB（minify 后，gzip 44 KB → 8 KB）。package.json 出口路径与公开 API 不变',
      'perf(BMapProvider)：v3 / v4 driver 按 SDK 版本动态加载，与 SDK 脚本并行下载；4.0+ 页面不再下载 v3Driver（约 12 KB）。v3Driver 复用 v4Driver，3.0 页面仍会加载两者。公开的 createDriver 保持同步签名',
      'fix(BMapProvider)：同一页面已加载 SDK 后再变更 globalConfig / protocol / timeout 等启动配置，改为触发 onLoadConflict（未传时打印 warn），保留现有 SDK、地图实例与视角，不再重挂子树；加载失败后修正配置可重新进入 loading',
      'fix(Layer)：data 与 dataKey 不变时，setDataParams 变化或移除也会用新参数重新 setData',
      'fix(pkg)：ESM / CJS 分别提供 index.d.ts / index.d.cts 类型声明，修复 TypeScript NodeNext 下 require 入口的类型解析',
      'test：真实浏览器巡检全部测试页（v3 / v4 × 90 页，逐个操作面板控件，捕获未捕获异常、console.error 与被吞掉的 SDK 调用失败）；全量组件生命周期契约；test:bundle 校验按需打包；test:package 校验 React 18 / 19、ESM / CJS、SSR 与 TS 消费',
    ],
  },
  {
    version: '2.2.1',
    date: '2026-12-16',
    changes: [
      'fix(Map)：customArea 从对象切到 false / 移除 prop 时，先恢复 mapStyleV2 ?? mapStyle ?? 空样式，再以空区域清除区域个性化；能力矩阵补注册 Map.setCustomArea，4.0 不再误报 unsupported',
      'fix(BMapProvider)：ak / version / serviceHost / language / plugins / globalConfig 等加载配置变化时立即回到 loading，不再把旧 driver 短暂暴露给使用新配置的子树',
      'perf(Overlay)：覆盖物挂载时不再重复调用 setOverlayOptions / showOverlay，1000 个 Marker 可少约 2000 次多余 SDK 调用',
      'fix(Layer)：data 从有值变为 undefined 时统一 clearData()（工厂图层、可视化图层、Line/Fill/PointIcon/PointShape/Feature/DOM/TrackLine），避免部分图层保留旧数据；TrackLine 同时停止播放并清除车辆',
      'fix(PointIconLayer / PointShapeLayer)：style 变化走运行时 setStyleOptions，不再整层重建；删除某个 style 键时回退重建恢复默认值；修正 PointShape shapeType 枚举与描边（strokeWeight > 0 才显示）说明',
      'fix(pkg)：exports 增加 ./package.json，支持 require("@baidumap/react-bmap/package.json")',
      'test：补齐 10 个 service / raw hook 专项测试，test-presence allowlist 清空',
    ],
  },
  {
    version: '2.2.0',
    date: '2026-12-14',
    changes: [
      'feat(Layer)：工厂图层新增运行时更新通道——data/visible/level/style/zIndex/opacity 等变化不再整层重建；GeoJSONLayer、MVTLayer、DistrictLayer、NormalLayer、Tile/Pixel/Raster/WMS/WMTS/XYZ 按 SDK 实际 setter 接入；可视化图层选项变化合并为一次 raw.setOptions',
      'feat：数据图层新增 dataKey prop，可只比较版本号、跳过 data 引用比较（适合 1w+ 要素原地复用）',
      'perf：数据 diff 统一为 useLayerData——默认引用比较（O(1)），render 期间不再 JSON.stringify / stableStringify(data)；Overlay / Control / Layer / 可视化图层共用 memo 比较器，忽略事件回调身份变化（回调由外层 shell 保持最新）',
      'perf：覆盖物 position / path 改为按引用触发 + 坐标线性比较，挂载时不再重复 setOverlayPosition / setOverlayPath；DeckglLayer 的 deckProps 改为运行时 setProps，不再序列化 layer 实例或重建 Deck',
      'fix：DOMLayer 异步模块 replay 读 null.config、nextTick 定时器读 null.style 两处崩溃；TrackLine 改属性后残留孤儿车辆；FillLayer 描边（内部 attach LineLayer）样式切换不生效',
      '注意：data 默认按引用比较，position / path 按坐标比较；三者都不支持原地修改，内容变化时请传新的对象/数组（大数据可传 dataKey）。事件回调由外层 shell 每次 render 刷新，memo 命中时仍能读到最新闭包',
    ],
  },
  {
    version: '2.1.3',
    date: '2026-12-14',
    changes: [
      'fix(Map)：customArea 在构造期已应用后，运行时 effect 首帧不再重复 setMapStyle + setCustomArea，修复进入页面时区域个性化样式「闪一下」的问题',
    ],
  },
  {
    version: '2.1.2',
    date: '2026-12-11',
    changes: [
      'fix(Map)：displayOptions 随地图构造选项下发，修复进入页面时先显示 POI/建筑再隐藏的闪烁；poi 开关自动同步 poiText/poiIcon（SDK 运行时只认这两项）',
      'perf(Map)：mapStyle / mapStyleV2 / displayOptions 改为浅比较去重，内联对象在 re-render 时不再重复调用 setMapStyle / setDisplayOptions',
      'test：新增「Map 样式去重（性能）」测试页与 v4Driver displayOptions 归一化单测',
    ],
  },
  {
    version: '2.1.1',
    date: '2026-12-09',
    changes: [
      'feat：PointLayer / PolylineLayer / PolygonLayer 支持要素编辑——editingId / editingStyle / editingOptions props，editstart / editend / vertexdragstart / vertexdragging / vertexdragend / vertexdel 事件，ref 提供 enableEditing / disableEditing / setFeatureStyle / getEditingId / getData',
      'test：三个可视化图层测试页补齐编辑操作（进入/结束编辑、读取编辑后数据、点击要素进入编辑）',
      'fix：TextLayer 创建时先 setData 再挂载，避免文字图集重建导致描边出现暗边',
    ],
  },
  {
    version: '2.1.0',
    date: '2026-11-20',
    changes: [
      '新增数据可视化图层（4.0+ Visualization）：HeatmapLayer / ClusterLayer / PointLayer / PolylineLayer / PolygonLayer / TextLayer / BarLayer / FlyLineLayer / TrackLine',
      '新增外部库接入图层：ThreejsLayer（宿主挂 window.THREE）、DeckglLayer（宿主挂 window.deck）、WebGLCustomLayer（原生 WebGL）',
      'TrackLine：支持命令式播放控制 ref（start/resume/pause/stop/setSpeed/setAutoFollow/setOptions）与 progress/statuschange 事件',
      'useEBikeRoute：电动车路线规划（与 useRidingRoute 同构，4.0+）',
      '新增 GeoJSONSource 静态工具（normalize/replaceGeometry/extractPoints/toLineStrings/toPolygons）；Polygon/Prism 支持 GeoJSON path',
      '类型补全：StyleExpress / VisualPickEvent / GraphEventMap / TrackLineEventMap / TruckRouteResult 等',
      'useLocalSearch：新增 LocalSearchSearchOption 类型（pageNum/pageCapacity/filter/bounds/sortBy/extra）',
    ],
  },
  {
    version: '2.0.7',
    date: '2026-11-20',
    changes: [
      'Map 新增 mask prop（MapMaskSpec | MapMaskSpec[]）：区域掩膜随地图构造首帧同步下发，进入页面不再「先亮后暗」闪烁；<MapMask> 子组件保留用于动态场景',
    ],
  },
  {
    version: '2.0.6',
    date: '2026-09-20',
    changes: [
      'npm 包更名为 @baidumap/react-bmap（并入 @baidumap 官方 scope；旧包 react-bmap 停止更新，请改装/改引 @baidumap/react-bmap）',
    ],
  },
  {
    version: '2.0.5',
    date: '2026-09-20',
    changes: [
      'fix：Map displayOptions 首帧不生效——设 { poi:false } 首帧仍会渲染出 POI 再隐藏。改为在地图构造阶段（tilesloaded 暴露 map 之前）同步下发 setDisplayOptions，首批瓦片即按目标显示配置渲染，消除闪烁',
    ],
  },
  {
    version: '2.0.4',
    date: '2026-09-20',
    changes: [
      'useLocalSearch：补齐 select / clearSelected / setLocation / enableAutoViewport / disableAutoViewport / enableFirstResultSelection / disableFirstResultSelection / setPageCapacity / getStatus 方法 + onPolylinesSet 回调',
      '路线 hook（Driving/Walking/Riding/Transit/Truck）：补 setPolylineStyle（运行时改路线折线样式）',
      'useBusLineSearch：补 enableAutoViewport / disableAutoViewport / setLocation / getStatus（clearResults 说明：SDK 无原生 clear，仅清 data 状态）',
      'useAutocomplete：补 setInputValue / setTypes / setLocation / getStatus',
      'useGeocoder：补 setOptions；useBoundary：补 parsebdStr',
      'MapMask：新增 points（任意多边形遮罩路径），bounds 改为可选（与 points 二选一，同时传以 points 为准）',
      'fix：路线 hook 首次 search 首帧不渲染的竞态（自动渲染模式下复用服务实例首搜不出线，现在首搜完成后同参补搜一次兜底，确保首帧出线；autoRender:false 不受影响）',
      '文档：use-driver 页补充「何时直接调 driver.createXxx」说明（仅当 handle 是组件给不了又必须传入的入参时才需要，如 Polyline icons）',
    ],
  },
  {
    version: '2.0.3',
    date: '2026-09-18',
    changes: [
      '全部渲染型 service hook 支持 autoRender: false（仅取数据、不自动渲染默认标注/路线）',
      'useConvertor：translate 内部按 100 点自动分批、并发请求再按序合并，支持 >100 点',
      'useGeocoder：新增 getPoints / getLocations 并发批量方法（Promise、保序、失败位 null）',
      'Map：新增 customArea prop（个性化生效区域，4.0+）',
      'Marker：支持 Label 作为子元素（随 marker 定位/拖拽跟随）',
      'Polygon：path 支持多坐标串 Point[][]（镂空 / 多环，对齐 JSAPI）',
      'InfoWindow：补 enableSearchTool（信息窗内搜索工具，4.0/GL）',
      '可编辑覆盖物支持 node / nodeT 编辑点图标（对齐 JSAPI）',
      'fix：Panorama albumsControl:false 隐藏失效；useTruckRoute 透传 waypoints；Map mapType 首帧闪烁',
    ],
  },
  {
    version: '2.0.2',
    changes: [
      'Panorama：补齐命令式句柄、控件开关、常量与全套事件',
      'service：回调型 hook 增加超时兜底；renderOptions.map 在 <Map> 内自动获取，新增 useMapReady',
      'Layer：Line / Fill / PointIcon 补齐事件、受控更新与数据驱动样式表达式',
      '新增 RawOverlay / RawControl（及同名 hook），挂载任意原生 Overlay / Control 实例',
      'Map：新增 displayOptions / bounds / enablePreferredLanguage / enableIconInfoWindow',
      'Control：新增 CustomControl 支持自定义控件',
      'fix：首帧个性化样式 / mapType 闪烁；能力矩阵版本归属校正',
    ],
  },
  {
    version: '2.0.1',
    changes: [
      'ThreeLayer 改为手写组件，补齐单测与文档',
      '补齐 L0–L4 自动化测试套件与上线前门禁',
      'BMapSDK 复用官方 jsapi 类型，几何转换获得真实类型',
      'Marker3D 重建时机改由 GL 就绪信号驱动，替换 500ms 盲等',
      'examples 改用 HashRouter，docs 构建产物不再入库',
    ],
  },
];
