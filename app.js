// Configurações do Supabase (utilizado para carregar LPM, LTM e Polígonos da União)
var SUPABASE_URL = "https://neyplzldyvtyupgljict.supabase.co";
var SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5leXBsemxkeXZ0eXVwZ2xqaWN0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk1MDI2NDQsImV4cCI6MjEwNTA3ODY0NH0.5OYss0v6DWPGTHtS24I1cWlb_dLdgGSPQmjj9t04P5c";

var supabaseClient = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

var map = null;
var verticesLayer = L.layerGroup();
var lpmLayer = L.layerGroup();
var ltmLayer = L.layerGroup();
var marinhaUnidaLayer = L.layerGroup(); // Base unificada: LPM + LTM + poligonos_uniao
var interseccaoLayer = L.layerGroup();  // Área da União (Roxa)
var vetorialLayer = L.layerGroup();     // Camada raiz para arquivos .gpkg e .shp

var loteSelecionado = null;
var verticesSelecionados = [];
var areaUniaoCalculadaM2 = null;
var marinhaProntaPromise = null;
var turfProntoPromise = null;
var shpjsProntoPromise = null;

// =========================================================================
// SISTEMA DE CAMADAS ESTILO QGIS (ÁRVORE, Z-INDEX, OPACIDADE, ZOOM, GPKG/SHP)
// =========================================================================
var qgisLayersState = [];
var qgisPanelContainer = null;
var qgisPanelCollapsed = true;
var qgisExpandedOpacityId = null;
var qgisDragSourceId = null;
var qgisVetorialCounter = 0;

// Paleta de alto contraste sobre imagem de satélite para camadas carregadas
var VETORIAL_PALETTE = [
  { color: "#2563eb", fillColor: "#3b82f6", label: "Azul" }
];

// Definições de projeção SIRGAS 2000 e SAD 69 para reprojeção automática no navegador
if (typeof proj4 !== 'undefined') {
  proj4.defs("EPSG:31985", "+proj=utm +zone=25 +south +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs");
  proj4.defs("EPSG:31984", "+proj=utm +zone=24 +south +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs");
  proj4.defs("EPSG:31983", "+proj=utm +zone=23 +south +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs");
  proj4.defs("EPSG:4674", "+proj=longlat +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs");
  proj4.defs("EPSG:29195", "+proj=utm +zone=25 +south +ellps=aust_SA +towgs84=-66.87,4.37,-38.52,0,0,0,0 +units=m +no_defs");
  proj4.defs("EPSG:4618", "+proj=longlat +ellps=aust_SA +towgs84=-66.87,4.37,-38.52,0,0,0,0 +units=m +no_defs");
}

function garantirTurfCarregado() {
  if (typeof window.turf !== 'undefined') {
    return Promise.resolve(window.turf);
  }
  if (turfProntoPromise) {
    return turfProntoPromise;
  }
  turfProntoPromise = new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/@turf/turf@7/turf.min.js';
    script.async = true;
    script.onload = () => resolve(window.turf || null);
    script.onerror = () => {
      console.warn("Turf.js não carregado via CDN; usando motor geométrico local.");
      resolve(null);
    };
    document.head.appendChild(script);
  });
  return turfProntoPromise;
}

function garantirShpjsCarregado() {
  if (typeof window.shp !== 'undefined') {
    return Promise.resolve(window.shp);
  }
  if (shpjsProntoPromise) {
    return shpjsProntoPromise;
  }
  shpjsProntoPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://unpkg.com/shpjs@4.0.4/dist/shp.min.js';
    script.async = true;
    script.onload = () => resolve(window.shp || null);
    script.onerror = () => reject(new Error("Falha ao carregar biblioteca de leitura Shapefile (shpjs)."));
    document.head.appendChild(script);
  });
  return shpjsProntoPromise;
}

window.onload = () => {
  aplicarTemaSalvo();
  garantirTurfCarregado();
  injetarEstilosPainelQgis();

  map = L.map('map', {
    zoomControl: true,
    attributionControl: true
  }).setView([-7.115, -34.863], 13);

  const sateliteLayer = L.tileLayer('https://{s}.google.com/vt/lyrs=s&x={x}&y={y}&z={z}', {
    subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
    maxZoom: 20,
    keepBuffer: 4,
    updateWhenIdle: false,
    attribution: '© Google Satélite'
  });

  sateliteLayer.on('tileerror', function (ev) {
    const img = ev.tile;
    const coords = ev.coords;
    if (!img || img.dataset.retried) return;
    img.dataset.retried = '1';
    img.src = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${coords.z}/${coords.y}/${coords.x}`;
  });

  sateliteLayer.addTo(map);

  // Escala métrica discreta no canto inferior
  L.control.scale({ imperial: false, metric: true, position: 'bottomleft' }).addTo(map);

  // Panes dedicados para controle de sobreposição estilo QGIS
  criarPaneCamada('pane_vetorial', 420);
  criarPaneCamada('pane_uniao', 430);
  criarPaneCamada('pane_ltm', 440);
  criarPaneCamada('pane_lpm', 450);
  criarPaneCamada('pane_vertices', 460);

  lpmLayer.addTo(map);
  ltmLayer.addTo(map);
  marinhaUnidaLayer.addTo(map);
  interseccaoLayer.addTo(map);
  vetorialLayer.addTo(map);
  verticesLayer.addTo(map);

  // Inicializa árvore de camadas estilo QGIS
  inicializarCamadasQgisPadrao();
  adicionarControleCamadasQgis();

  const inputGpkg = document.getElementById('input-gpkg');
  if (inputGpkg) {
    inputGpkg.addEventListener('change', carregarArquivosGpkg);
  }

  const inputShp = document.getElementById('input-shp');
  if (inputShp) {
    inputShp.addEventListener('change', carregarArquivosShp);
  }

  marinhaProntaPromise = carregarCamadasMarinha();
};

function criarPaneCamada(paneName, zIndex) {
  if (!map) return null;
  let pane = map.getPane(paneName);
  if (!pane) {
    pane = map.createPane(paneName);
  }
  pane.style.zIndex = String(zIndex);
  return pane;
}

// =========================================================================
// PAINEL DE CAMADAS ESTILO QGIS
// =========================================================================
function injetarEstilosPainelQgis() {
  if (document.getElementById('qgis-layer-panel-styles')) return;
  const style = document.createElement('style');
  style.id = 'qgis-layer-panel-styles';
  style.textContent = `
    .qgis-layers-control {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
      color: #0f172a;
      user-select: none;
    }
    .qgis-toggle-btn {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      background: rgba(255, 255, 255, 0.96);
      color: #0f172a;
      border: 1px solid rgba(15, 23, 42, 0.14);
      border-radius: 8px;
      padding: 7px 12px;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      box-shadow: 0 4px 14px rgba(15, 23, 42, 0.16);
      transition: all 0.15s ease;
    }
    .qgis-toggle-btn:hover {
      background: #ffffff;
      transform: translateY(-1px);
    }
    .qgis-drawer {
      width: 292px;
      max-height: 410px;
      display: flex;
      flex-direction: column;
      background: rgba(255, 255, 255, 0.97);
      border: 1px solid rgba(15, 23, 42, 0.15);
      border-radius: 10px;
      box-shadow: 0 10px 28px rgba(15, 23, 42, 0.22);
      overflow: hidden;
      backdrop-filter: blur(8px);
    }
    .qgis-drawer-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 9px 11px;
      background: #f8fafc;
      border-bottom: 1px solid #e2e8f0;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.02em;
      text-transform: uppercase;
      color: #334155;
    }
    .qgis-header-actions {
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .qgis-icon-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 22px;
      height: 22px;
      border: none;
      border-radius: 5px;
      background: transparent;
      color: #475569;
      cursor: pointer;
      font-size: 11px;
      transition: background 0.12s ease, color 0.12s ease;
    }
    .qgis-icon-btn:hover {
      background: #e2e8f0;
      color: #0f172a;
    }
    .qgis-icon-btn.is-danger:hover {
      background: #fee2e2;
      color: #dc2626;
    }
    .qgis-layer-list {
      overflow-y: auto;
      padding: 6px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .qgis-layer-item {
      border: 1px solid #e2e8f0;
      border-radius: 7px;
      background: #ffffff;
      padding: 6px 7px;
      transition: border-color 0.15s ease, background 0.15s ease;
    }
    .qgis-layer-item.is-drag-over {
      border-color: #2563eb;
      background: #eff6ff;
    }
    .qgis-layer-item.is-hidden-layer {
      opacity: 0.62;
    }
    .qgis-layer-row {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .qgis-drag-handle {
      cursor: grab;
      color: #94a3b8;
      font-size: 11px;
      padding: 0 2px;
    }
    .qgis-checkbox {
      width: 14px;
      height: 14px;
      cursor: pointer;
      accent-color: #2563eb;
      margin: 0;
    }
    .qgis-swatch {
      width: 14px;
      height: 14px;
      flex-shrink: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .qgis-swatch-poly {
      width: 13px;
      height: 13px;
      border-radius: 3px;
      border: 2px solid;
    }
    .qgis-swatch-line {
      width: 14px;
      height: 3px;
      border-radius: 2px;
    }
    .qgis-swatch-point {
      width: 9px;
      height: 9px;
      border-radius: 50%;
      border: 2px solid;
    }
    .qgis-layer-title {
      flex: 1;
      font-size: 12px;
      font-weight: 500;
      color: #1e293b;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .qgis-layer-tools {
      display: flex;
      align-items: center;
      gap: 1px;
    }
    .qgis-opacity-row {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-top: 6px;
      padding-top: 5px;
      border-top: 1px dashed #e2e8f0;
      font-size: 11px;
      color: #64748b;
    }
    .qgis-opacity-row input[type="range"] {
      flex: 1;
      height: 4px;
      cursor: pointer;
      accent-color: #2563eb;
    }
    .qgis-drawer-footer {
      padding: 6px 10px;
      background: #f8fafc;
      border-top: 1px solid #e2e8f0;
      font-size: 10.5px;
      color: #64748b;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

    /* Dark Mode do Painel QGIS */
    body.dark-mode .qgis-toggle-btn {
      background: rgba(15, 23, 42, 0.94);
      color: #f1f5f9;
      border-color: rgba(148, 163, 184, 0.25);
    }
    body.dark-mode .qgis-toggle-btn:hover {
      background: #1e293b;
    }
    body.dark-mode .qgis-drawer {
      background: rgba(15, 23, 42, 0.96);
      border-color: rgba(148, 163, 184, 0.25);
      color: #f1f5f9;
    }
    body.dark-mode .qgis-drawer-header,
    body.dark-mode .qgis-drawer-footer {
      background: #0b1120;
      border-color: #1e293b;
      color: #cbd5e1;
    }
    body.dark-mode .qgis-layer-item {
      background: #1e293b;
      border-color: #334155;
    }
    body.dark-mode .qgis-layer-item.is-drag-over {
      border-color: #38bdf8;
      background: #0f172a;
    }
    body.dark-mode .qgis-layer-title {
      color: #f1f5f9;
    }
    body.dark-mode .qgis-icon-btn {
      color: #94a3b8;
    }
    body.dark-mode .qgis-icon-btn:hover {
      background: #334155;
      color: #f8fafc;
    }
    body.dark-mode .qgis-icon-btn.is-danger:hover {
      background: rgba(220, 38, 38, 0.22);
      color: #f87171;
    }
    body.dark-mode .qgis-opacity-row {
      border-top-color: #334155;
      color: #94a3b8;
    }
  `;
  document.head.appendChild(style);
}

function inicializarCamadasQgisPadrao() {
  // Índice 0 fica no TOPO da pilha visual
  qgisLayersState = [
    {
      id: 'vertices',
      name: 'Vértices (P1..Pn)',
      type: 'point',
      color: '#0f172a',
      fillColor: '#ffffff',
      opacity: 0.95,
      visible: true,
      layer: verticesLayer,
      pane: 'pane_vertices',
      removable: false
    },
    {
      id: 'lpm',
      name: 'LPM (Praiamar Médio)',
      type: 'line',
      color: '#ef4444',
      fillColor: '#ef4444',
      opacity: 0.9,
      visible: true,
      layer: lpmLayer,
      pane: 'pane_lpm',
      removable: false
    },
    {
      id: 'ltm',
      name: 'LTM (Terrenos de Marinha)',
      type: 'line',
      color: '#facc15',
      fillColor: '#facc15',
      opacity: 0.9,
      visible: true,
      layer: ltmLayer,
      pane: 'pane_ltm',
      removable: false
    },
    {
      id: 'uniao',
      name: 'Área da União (LPM + LTM)',
      type: 'polygon',
      color: '#7e22ce',
      fillColor: '#a855f7',
      opacity: 0.65,
      visible: true,
      layer: interseccaoLayer,
      pane: 'pane_uniao',
      removable: false
    }
  ];
  sincronizarZIndexCamadasQgis();
}

function elevarCamadaRecursivo(lyr) {
  if (!lyr) return;
  if (typeof lyr.eachLayer === 'function') {
    lyr.eachLayer(elevarCamadaRecursivo);
  } else if (typeof lyr.bringToFront === 'function') {
    lyr.bringToFront();
  }
}

function sincronizarZIndexCamadasQgis() {
  if (!map) return;
  const total = qgisLayersState.length;
  for (let index = total - 1; index >= 0; index--) {
    const item = qgisLayersState[index];
    const zIndex = 410 + (total - index) * 10;
    const pane = criarPaneCamada(item.pane, zIndex);
    if (pane) {
      pane.style.zIndex = String(zIndex);
    }
    if (item.visible && item.layer) {
      elevarCamadaRecursivo(item.layer);
    }
  }
}

function adicionarControleCamadasQgis() {
  const QgisControl = L.Control.extend({
    options: { position: 'topright' },
    onAdd: function () {
      const container = L.DomUtil.create('div', 'qgis-layers-control');
      L.DomEvent.disableClickPropagation(container);
      L.DomEvent.disableScrollPropagation(container);
      qgisPanelContainer = container;
      renderizarPainelCamadasQgis();
      return container;
    }
  });
  map.addControl(new QgisControl());
}

function alternarPainelQgis(abrir) {
  qgisPanelCollapsed = typeof abrir === 'boolean' ? !abrir : !qgisPanelCollapsed;
  renderizarPainelCamadasQgis();
}

function bloquearArrasteCardOpacidade(el) {
  if (!el) return;
  const card = el.closest('.qgis-layer-item');
  if (card) {
    card.setAttribute('draggable', 'false');
  }
}

function restaurarArrasteCardOpacidade(el) {
  if (!el) return;
  const card = el.closest('.qgis-layer-item');
  if (card) {
    card.setAttribute('draggable', 'true');
  }
}

function renderizarPainelCamadasQgis() {
  if (!qgisPanelContainer) return;

  if (qgisPanelCollapsed) {
    qgisPanelContainer.innerHTML = `
      <button type="button" class="qgis-toggle-btn" title="Abrir Painel de Camadas (QGIS)" onclick="alternarPainelQgis(true)">
        <i class="fa-solid fa-layer-group" style="color:#2563eb;"></i>
        <span>Camadas (${qgisLayersState.length})</span>
      </button>
    `;
    return;
  }

  const itensHtml = qgisLayersState.map((item, idx) => {
    const swatchHtml = item.type === 'line'
      ? `<span class="qgis-swatch"><span class="qgis-swatch-line" style="background:${item.color};"></span></span>`
      : item.type === 'point'
        ? `<span class="qgis-swatch"><span class="qgis-swatch-point" style="background:${item.fillColor}; border-color:${item.color};"></span></span>`
        : `<span class="qgis-swatch"><span class="qgis-swatch-poly" style="background:${item.fillColor}; border-color:${item.color};"></span></span>`;

    const isOpacityOpen = qgisExpandedOpacityId === item.id;
    const pct = Math.round((item.opacity ?? 0.7) * 100);

    return `
      <div class="qgis-layer-item ${item.visible ? '' : 'is-hidden-layer'}"
           draggable="true"
           data-layer-id="${item.id}"
           ondragstart="onQgisDragStart(event, '${item.id}')"
           ondragover="onQgisDragOver(event)"
           ondragleave="onQgisDragLeave(event)"
           ondrop="onQgisDrop(event, '${item.id}')">
        <div class="qgis-layer-row">
          <span class="qgis-drag-handle" title="Arraste para reordenar sobreposição"><i class="fa-solid fa-grip-vertical"></i></span>
          <input type="checkbox" class="qgis-checkbox" ${item.visible ? 'checked' : ''}
                 title="Exibir / Ocultar camada"
                 onchange="alternarVisibilidadeCamadaQgis('${item.id}', this.checked)">
          ${swatchHtml}
          <span class="qgis-layer-title" title="${item.name}">${item.name}</span>
          <div class="qgis-layer-tools">
            ${item.isUserVector ? `
              <button type="button" class="qgis-icon-btn" title="Abrir Tabela de Atributos" onclick="abrirTabelaAtributos('${item.id}')">
                <i class="fa-solid fa-table-list"></i>
              </button>
            ` : ''}
            <button type="button" class="qgis-icon-btn" title="Aproximar para a camada" onclick="aproximarParaCamadaQgis('${item.id}')">
              <i class="fa-solid fa-crosshairs"></i>
            </button>
            <button type="button" class="qgis-icon-btn" title="Opacidade da camada" onclick="alternarControleOpacidadeQgis('${item.id}')">
              <i class="fa-solid fa-sliders"></i>
            </button>
            <button type="button" class="qgis-icon-btn" title="Mover para cima" ${idx === 0 ? 'disabled style="opacity:0.35;"' : ''} onclick="moverCamadaQgis('${item.id}', -1)">
              <i class="fa-solid fa-arrow-up"></i>
            </button>
            <button type="button" class="qgis-icon-btn" title="Mover para baixo" ${idx === qgisLayersState.length - 1 ? 'disabled style="opacity:0.35;"' : ''} onclick="moverCamadaQgis('${item.id}', 1)">
              <i class="fa-solid fa-arrow-down"></i>
            </button>
            ${item.removable ? `
              <button type="button" class="qgis-icon-btn is-danger" title="Remover camada" onclick="removerCamadaQgis('${item.id}')">
                <i class="fa-solid fa-xmark"></i>
              </button>
            ` : ''}
          </div>
        </div>
        ${isOpacityOpen ? `
          <div class="qgis-opacity-row"
               onpointerdown="event.stopPropagation(); bloquearArrasteCardOpacidade(this);"
               onmousedown="event.stopPropagation(); bloquearArrasteCardOpacidade(this);"
               ontouchstart="event.stopPropagation(); bloquearArrasteCardOpacidade(this);"
               onpointerup="restaurarArrasteCardOpacidade(this);"
               onmouseup="restaurarArrasteCardOpacidade(this);"
               ontouchend="restaurarArrasteCardOpacidade(this);">
            <span>Opacidade</span>
            <input type="range" min="0" max="100" value="${pct}"
                   draggable="false"
                   ondragstart="event.preventDefault(); event.stopPropagation();"
                   onpointerdown="event.stopPropagation(); bloquearArrasteCardOpacidade(this);"
                   onpointerup="restaurarArrasteCardOpacidade(this);"
                   onpointercancel="restaurarArrasteCardOpacidade(this);"
                   oninput="alterarOpacidadeCamadaQgis('${item.id}', this.value)"
                   onchange="restaurarArrasteCardOpacidade(this);">
            <span style="min-width:30px; text-align:right;">${pct}%</span>
          </div>
        ` : ''}
      </div>
    `;
  }).join('');

  qgisPanelContainer.innerHTML = `
    <div class="qgis-drawer">
      <div class="qgis-drawer-header">
        <span><i class="fa-solid fa-layer-group" style="color:#2563eb; margin-right:5px;"></i>Camadas</span>
        <div class="qgis-header-actions">
          <button type="button" class="qgis-icon-btn" title="Recolher painel" onclick="alternarPainelQgis(false)">
            <i class="fa-solid fa-chevron-up"></i>
          </button>
        </div>
      </div>
      <div class="qgis-layer-list">
        ${itensHtml}
      </div>
      <div class="qgis-drawer-footer">
        <span>Arraste ou use ↑↓ para ordem</span>
        <span>SIRGAS 2000</span>
      </div>
    </div>
  `;
}

function alternarVisibilidadeCamadaQgis(id, visivel) {
  const item = qgisLayersState.find(l => l.id === id);
  if (!item || !map) return;
  item.visible = visivel;

  if (visivel) {
    if (!map.hasLayer(item.layer)) {
      item.layer.addTo(map);
    }
    sincronizarZIndexCamadasQgis();
  } else {
    if (map.hasLayer(item.layer)) {
      map.removeLayer(item.layer);
    }
  }
  renderizarPainelCamadasQgis();
}

function aproximarParaCamadaQgis(id) {
  const item = qgisLayersState.find(l => l.id === id);
  if (!item || !map) return;

  const bounds = obterBoundsDeLayerGroup(item.layer);
  if (bounds && bounds.isValid()) {
    map.fitBounds(bounds, { padding: [55, 55], maxZoom: 19 });
  } else {
    alert(`A camada "${item.name}" não possui feições carregadas no momento.`);
  }
}

function obterBoundsDeLayerGroup(group) {
  const totalBounds = L.latLngBounds([]);
  if (!group) return totalBounds;

  if (typeof group.getBounds === 'function') {
    const b = group.getBounds();
    if (b && b.isValid()) totalBounds.extend(b);
  }
  if (typeof group.eachLayer === 'function') {
    group.eachLayer(sub => {
      if (typeof sub.getBounds === 'function') {
        const b = sub.getBounds();
        if (b && b.isValid()) totalBounds.extend(b);
      } else if (typeof sub.getLatLng === 'function') {
        totalBounds.extend(sub.getLatLng());
      } else if (typeof sub.eachLayer === 'function') {
        const subB = obterBoundsDeLayerGroup(sub);
        if (subB && subB.isValid()) totalBounds.extend(subB);
      }
    });
  }
  return totalBounds;
}

function alternarControleOpacidadeQgis(id) {
  qgisExpandedOpacityId = qgisExpandedOpacityId === id ? null : id;
  renderizarPainelCamadasQgis();
}

function alterarOpacidadeCamadaQgis(id, valorPct) {
  const item = qgisLayersState.find(l => l.id === id);
  if (!item) return;
  const op = Math.max(0, Math.min(1, Number(valorPct) / 100));
  item.opacity = op;

  const aplicarOpacidadeRecursivo = (lyr) => {
    if (!lyr) return;
    if (typeof lyr.setStyle === 'function') {
      if (item.type === 'line' || item.isUserVector) {
        lyr.setStyle({ opacity: op, fillOpacity: 0 });
      } else {
        lyr.setStyle({ fillOpacity: op, opacity: Math.max(0.25, op) });
      }
    }
    if (typeof lyr.eachLayer === 'function') {
      lyr.eachLayer(aplicarOpacidadeRecursivo);
    }
  };

  aplicarOpacidadeRecursivo(item.layer);

  const card = qgisPanelContainer?.querySelector(`[data-layer-id="${id}"] .qgis-opacity-row span:last-child`);
  if (card) card.innerText = `${Math.round(op * 100)}%`;
}

function moverCamadaQgis(id, direcao) {
  const idx = qgisLayersState.findIndex(l => l.id === id);
  if (idx === -1) return;
  const novoIdx = idx + direcao;
  if (novoIdx < 0 || novoIdx >= qgisLayersState.length) return;

  const [removido] = qgisLayersState.splice(idx, 1);
  qgisLayersState.splice(novoIdx, 0, removido);
  sincronizarZIndexCamadasQgis();
  renderizarPainelCamadasQgis();
}

function onQgisDragStart(ev, id) {
  // Evita arraste da camada se a interação começou no controle de opacidade
  const alvo = ev.target;
  if (alvo && (alvo.tagName === 'INPUT' || (alvo.closest && alvo.closest('.qgis-opacity-row')))) {
    ev.preventDefault();
    return;
  }

  qgisDragSourceId = id;
  if (ev.dataTransfer) {
    ev.dataTransfer.effectAllowed = 'move';
    ev.dataTransfer.setData('text/plain', id);
  }
}

function onQgisDragOver(ev) {
  ev.preventDefault();
  const card = ev.currentTarget;
  if (card) card.classList.add('is-drag-over');
}

function onQgisDragLeave(ev) {
  const card = ev.currentTarget;
  if (card) card.classList.remove('is-drag-over');
}

function onQgisDrop(ev, targetId) {
  ev.preventDefault();
  const card = ev.currentTarget;
  if (card) card.classList.remove('is-drag-over');

  const sourceId = qgisDragSourceId || (ev.dataTransfer && ev.dataTransfer.getData('text/plain'));
  qgisDragSourceId = null;
  if (!sourceId || sourceId === targetId) return;

  const fromIdx = qgisLayersState.findIndex(l => l.id === sourceId);
  const toIdx = qgisLayersState.findIndex(l => l.id === targetId);
  if (fromIdx === -1 || toIdx === -1) return;

  const [moved] = qgisLayersState.splice(fromIdx, 1);
  qgisLayersState.splice(toIdx, 0, moved);
  sincronizarZIndexCamadasQgis();
  renderizarPainelCamadasQgis();
}

function removerCamadaQgis(id) {
  const idx = qgisLayersState.findIndex(l => l.id === id);
  if (idx === -1) return;
  const [item] = qgisLayersState.splice(idx, 1);

  if (item && item.layer) {
    vetorialLayer.removeLayer(item.layer);
    if (map && map.hasLayer(item.layer)) {
      map.removeLayer(item.layer);
    }
  }
  if (item && item.meta && item.meta.uniaoSubLayer) {
    interseccaoLayer.removeLayer(item.meta.uniaoSubLayer);
  }

  const restantes = qgisLayersState.filter(l => l.isUserVector);
  if (restantes.length === 0) {
    limparTodasCamadasVetoriais();
  } else {
    recalcularResumoCamadasAtivas();
    renderizarPainelCamadasQgis();
  }
}

// =========================================================================
// TABELA DE ATRIBUTOS DAS CAMADAS CARREGADAS
// =========================================================================
function escaparHtml(valor) {
  if (valor === null || valor === undefined) return '';
  return String(valor)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function abrirTabelaAtributos(camadaIdOpcional) {
  const camadasUsuario = qgisLayersState.filter(l => l.isUserVector);
  if (!camadasUsuario.length) return;

  const selectEl = document.getElementById('select-camada-atributos');
  const filtroEl = document.getElementById('input-filtro-atributos');
  const modalEl = document.getElementById('modal-atributos');

  if (selectEl) {
    selectEl.innerHTML = camadasUsuario.map(c =>
      `<option value="${c.id}">${escaparHtml(c.name)} (${c.meta.featuresWgs84.length} feições)</option>`
    ).join('');

    if (camadaIdOpcional && camadasUsuario.some(c => c.id === camadaIdOpcional)) {
      selectEl.value = camadaIdOpcional;
    }
  }

  if (filtroEl) filtroEl.value = '';
  renderizarTabelaAtributos();

  if (modalEl) modalEl.classList.add('is-active');
}

function fecharTabelaAtributos() {
  const modalEl = document.getElementById('modal-atributos');
  if (modalEl) modalEl.classList.remove('is-active');
}

function renderizarTabelaAtributos() {
  const selectEl = document.getElementById('select-camada-atributos');
  const filtroEl = document.getElementById('input-filtro-atributos');
  const theadEl = document.getElementById('thead-atributos');
  const tbodyEl = document.getElementById('tbody-atributos');
  const contagemEl = document.getElementById('txt-contagem-atributos');

  if (!selectEl || !theadEl || !tbodyEl) return;

  const item = qgisLayersState.find(l => l.id === selectEl.value && l.isUserVector);
  if (!item || !item.meta || !Array.isArray(item.meta.featuresWgs84)) {
    theadEl.innerHTML = '';
    tbodyEl.innerHTML = '<tr><td class="has-text-centered py-4">Nenhum atributo disponível.</td></tr>';
    if (contagemEl) contagemEl.innerText = '0 feições';
    return;
  }

  const features = item.meta.featuresWgs84;
  const termo = (filtroEl?.value || '').trim().toLowerCase();

  // Coleta todas as colunas únicas das feições
  const colunasSet = new Set();
  features.forEach(ft => {
    Object.keys(ft.properties || {}).forEach(k => colunasSet.add(k));
  });
  const colunas = Array.from(colunasSet);

  theadEl.innerHTML = `
    <tr>
      <th style="width: 48px;">#</th>
      ${colunas.length
        ? colunas.map(col => `<th>${escaparHtml(col)}</th>`).join('')
        : '<th>Atributos</th>'}
    </tr>
  `;

  const linhasFiltradas = [];
  features.forEach((ft, idxOriginal) => {
    const props = ft.properties || {};
    if (termo) {
      const bateu = colunas.some(col => String(props[col] ?? '').toLowerCase().includes(termo));
      if (!bateu) return;
    }
    linhasFiltradas.push({ ft, idxOriginal });
  });

  if (!linhasFiltradas.length) {
    tbodyEl.innerHTML = `
      <tr>
        <td colspan="${Math.max(2, colunas.length + 1)}" class="has-text-centered has-text-grey py-4">
          Nenhum registro encontrado para o filtro aplicado.
        </td>
      </tr>
    `;
  } else {
    tbodyEl.innerHTML = linhasFiltradas.map(({ ft, idxOriginal }) => {
      const props = ft.properties || {};
      const celulas = colunas.length
        ? colunas.map(col => {
            const val = props[col] === null || props[col] === undefined ? '' : String(props[col]);
            return `<td title="${escaparHtml(val)}">${escaparHtml(val)}</td>`;
          }).join('')
        : '<td class="has-text-grey is-italic">Sem atributos tabulares</td>';

      return `
        <tr title="Clique para aproximar na feição no mapa" onclick="aproximarFeicaoAtributo('${item.id}', ${idxOriginal})">
          <td class="has-text-weight-semibold">${idxOriginal + 1}</td>
          ${celulas}
        </tr>
      `;
    }).join('');
  }

  if (contagemEl) {
    contagemEl.innerText = termo
      ? `Exibindo ${linhasFiltradas.length} de ${features.length} feições`
      : `${features.length} ${features.length === 1 ? 'feição' : 'feições'} • Clique em uma linha para aproximar no mapa`;
  }
}

function aproximarFeicaoAtributo(camadaId, featureIndex) {
  const item = qgisLayersState.find(l => l.id === camadaId && l.isUserVector);
  if (!item || !item.meta || !map) return;

  const ft = item.meta.featuresWgs84[featureIndex];
  if (!ft || !ft.geometry) return;

  if (!item.visible) {
    alternarVisibilidadeCamadaQgis(camadaId, true);
  }

  const tempLayer = L.geoJSON(ft);
  const bounds = tempLayer.getBounds();
  if (bounds && bounds.isValid()) {
    fecharTabelaAtributos();
    map.fitBounds(bounds, { padding: [70, 70], maxZoom: 19 });
  }
}

function exportarAtributosCsv() {
  const selectEl = document.getElementById('select-camada-atributos');
  if (!selectEl) return;

  const item = qgisLayersState.find(l => l.id === selectEl.value && l.isUserVector);
  if (!item || !item.meta || !item.meta.featuresWgs84.length) return;

  const features = item.meta.featuresWgs84;
  const colunasSet = new Set();
  features.forEach(ft => Object.keys(ft.properties || {}).forEach(k => colunasSet.add(k)));
  const colunas = Array.from(colunasSet);

  const escaparCsv = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return `"${s.replace(/"/g, '""')}"`;
  };

  const linhas = [
    colunas.map(escaparCsv).join(';'),
    ...features.map(ft => colunas.map(c => escaparCsv((ft.properties || {})[c])).join(';'))
  ];

  const blob = new Blob(["\uFEFF" + linhas.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const nomeBase = item.name.replace(/[^a-zA-Z0-9_-]/g, '_');
  saveAs(blob, `Atributos_${nomeBase}.csv`);
}

// =========================================================================
// MODO ESCURO (DARK MODE)
// =========================================================================
function alternarModoEscuro() {
  const isDark = document.body.classList.toggle('dark-mode');
  localStorage.setItem('spu_dark_mode', isDark ? '1' : '0');
  atualizarBotaoTema(isDark);
}

function aplicarTemaSalvo() {
  const isDark = localStorage.getItem('spu_dark_mode') === '1';
  if (isDark) {
    document.body.classList.add('dark-mode');
  }
  atualizarBotaoTema(isDark);
}

function atualizarBotaoTema(isDark) {
  const icone = document.getElementById('icone-tema');
  const texto = document.getElementById('texto-tema');
  const botao = document.getElementById('btn-tema-escuro');

  if (icone) {
    icone.className = isDark ? 'fa-solid fa-sun' : 'fa-solid fa-moon';
  }
  if (texto) {
    texto.innerText = isDark ? 'Modo Claro' : 'Modo Escuro';
  }
  if (botao) {
    botao.classList.toggle('is-warning', isDark);
    botao.classList.toggle('is-dark', !isDark);
  }
}

function formatarNumeroAreaBr(valor) {
  return Number(valor || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

// =========================================================================
// CARREGAMENTO DAS CAMADAS DE REFERÊNCIA DA UNIÃO (LPM + LTM)
// =========================================================================
function normalizarParaPoligonoUniao(geom) {
  if (!geom) return null;
  if (geom.type === 'Polygon' || geom.type === 'MultiPolygon') {
    return geom;
  }
  if (geom.type === 'LineString' && Array.isArray(geom.coordinates) && geom.coordinates.length >= 4) {
    const prim = geom.coordinates[0];
    const ult = geom.coordinates[geom.coordinates.length - 1];
    if (Math.hypot(prim[0] - ult[0], prim[1] - ult[1]) < 1e-6) {
      return { type: 'Polygon', coordinates: [geom.coordinates] };
    }
  }
  if (geom.type === 'MultiLineString' && Array.isArray(geom.coordinates)) {
    const polys = [];
    for (const line of geom.coordinates) {
      if (Array.isArray(line) && line.length >= 4) {
        const prim = line[0];
        const ult = line[line.length - 1];
        if (Math.hypot(prim[0] - ult[0], prim[1] - ult[1]) < 1e-6) {
          polys.push([line]);
        }
      }
    }
    if (polys.length > 0) {
      return { type: 'MultiPolygon', coordinates: polys };
    }
  }
  return geom;
}

async function carregarCamadasMarinha() {
  try {
    // 1. LPM (Linha do Preamar Médio)
    const resLpm = await supabaseClient.rpc('buscar_lpm');
    if (resLpm.data && Array.isArray(resLpm.data)) {
      resLpm.data.forEach(item => {
        if (item.geom_wgs84) {
          const gLpm = typeof item.geom_wgs84 === 'string' ? JSON.parse(item.geom_wgs84) : item.geom_wgs84;
          L.geoJSON(gLpm, {
            pane: 'pane_lpm',
            style: { color: '#ef4444', weight: 2, opacity: 0.9 }
          })
          .bindTooltip("<b>LPM</b><br>Linha do Preamar Médio", { sticky: true })
          .addTo(lpmLayer);

          L.geoJSON(normalizarParaPoligonoUniao(gLpm), {
            style: { color: 'transparent', weight: 0, fillColor: 'transparent', fillOpacity: 0 }
          }).addTo(marinhaUnidaLayer);
        }
      });
    }

    // 2. LTM (Linha de Terrenos de Marinha)
    const resLtm = await supabaseClient.rpc('buscar_ltm');
    if (resLtm.data && Array.isArray(resLtm.data)) {
      resLtm.data.forEach(item => {
        if (item.geom_wgs84) {
          const gLtm = typeof item.geom_wgs84 === 'string' ? JSON.parse(item.geom_wgs84) : item.geom_wgs84;
          L.geoJSON(gLtm, {
            pane: 'pane_ltm',
            style: { color: '#facc15', weight: 2, opacity: 0.9 }
          })
          .bindTooltip("<b>LTM</b><br>Linha de Terrenos de Marinha", { sticky: true })
          .addTo(ltmLayer);

          L.geoJSON(normalizarParaPoligonoUniao(gLtm), {
            style: { color: 'transparent', weight: 0, fillColor: 'transparent', fillOpacity: 0 }
          }).addTo(marinhaUnidaLayer);
        }
      });
    }

    // 3. Polígonos consolidados da União (poligonos_uniao)
    const resUnido = await supabaseClient.rpc('get_poligono_marinha_geojson');
    if (resUnido.data) {
      const geojsonMarinha = typeof resUnido.data === 'string' ? JSON.parse(resUnido.data) : resUnido.data;
      L.geoJSON(normalizarParaPoligonoUniao(geojsonMarinha), {
        style: { color: 'transparent', weight: 0, fillColor: 'transparent', fillOpacity: 0 }
      }).addTo(marinhaUnidaLayer);
    }

    try {
      const resTodosUniao = await supabaseClient.rpc('get_todos_poligonos_uniao_geojson');
      if (resTodosUniao.data) {
        const gjTodos = typeof resTodosUniao.data === 'string' ? JSON.parse(resTodosUniao.data) : resTodosUniao.data;
        L.geoJSON(normalizarParaPoligonoUniao(gjTodos), {
          style: { color: 'transparent', weight: 0, fillColor: 'transparent', fillOpacity: 0 }
        }).addTo(marinhaUnidaLayer);
      }
    } catch (_) {}

    try {
      const { data: rowsUniao, error: errUniao } = await supabaseClient
        .from('poligonos_uniao')
        .select('*');
      if (!errUniao && Array.isArray(rowsUniao)) {
        rowsUniao.forEach(r => {
          const rawGeom = r.geom_wgs84 || r.geojson;
          if (!rawGeom) return;
          try {
            const parsed = typeof rawGeom === 'string' ? JSON.parse(rawGeom) : rawGeom;
            if (parsed && parsed.type) {
              L.geoJSON(normalizarParaPoligonoUniao(parsed), {
                style: { color: 'transparent', weight: 0, fillColor: 'transparent', fillOpacity: 0 }
              }).addTo(marinhaUnidaLayer);
            }
          } catch (_) {}
        });
      }
    } catch (_) {}

  } catch (err) {
    console.error("Erro ao carregar camadas de marinha:", err);
  }
}

// =========================================================================
// CÁLCULOS GEODÉSICOS / TOPOGRÁFICOS EM SIRGAS 2000 UTM 25S (EPSG:31985)
// =========================================================================
function calcularAzimute(deltaX, deltaY) {
  if (isNaN(deltaX) || isNaN(deltaY)) return "0° 0' 0\"";
  let azimuteRad = Math.atan2(deltaX, deltaY);
  let azimuteDeg = azimuteRad * (180 / Math.PI);
  if (azimuteDeg < 0) azimuteDeg += 360;

  const d = Math.floor(azimuteDeg);
  const minFloat = (azimuteDeg - d) * 60;
  const m = Math.floor(minFloat);
  const s = Math.round((minFloat - m) * 60);

  return `${d}° ${m}' ${s}"`;
}

function detectarSrsPorCoordenadas(geom) {
  const extrairPrimeiraCoord = (g) => {
    if (!g) return null;
    if (g.type === 'Point') return g.coordinates;
    if (g.type === 'LineString' || g.type === 'MultiPoint') return g.coordinates[0];
    if (g.type === 'Polygon' || g.type === 'MultiLineString') return g.coordinates[0]?.[0];
    if (g.type === 'MultiPolygon') return g.coordinates[0]?.[0]?.[0];
    return null;
  };
  const pt = extrairPrimeiraCoord(geom);
  if (!pt || pt.length < 2) return 4326;
  const [x, y] = pt;
  if (Math.abs(x) <= 180 && Math.abs(y) <= 90) return 4326;
  return 31985;
}

function converterGeometriaParaSirgas25S(geom, srsId) {
  if (!geom) return null;
  const srsEfetivo = srsId || detectarSrsPorCoordenadas(geom);

  const coordParaSirgas25S = (coord) => {
    if (srsEfetivo === 31985) return [coord[0], coord[1]];
    const srcProj = `EPSG:${srsEfetivo}`;
    if (typeof proj4 !== 'undefined' && proj4.defs(srcProj) && proj4.defs("EPSG:31985")) {
      return proj4(srcProj, "EPSG:31985", [coord[0], coord[1]]);
    }
    return [coord[0], coord[1]];
  };

  const ringParaSirgas = (ring) => ring.map(coordParaSirgas25S);

  if (geom.type === "Point") {
    return { type: "Point", coordinates: coordParaSirgas25S(geom.coordinates) };
  }
  if (geom.type === "MultiPoint") {
    return { type: "MultiPoint", coordinates: geom.coordinates.map(coordParaSirgas25S) };
  }
  if (geom.type === "LineString") {
    return { type: "LineString", coordinates: ringParaSirgas(geom.coordinates) };
  }
  if (geom.type === "MultiLineString") {
    return { type: "MultiLineString", coordinates: geom.coordinates.map(ringParaSirgas) };
  }
  if (geom.type === "Polygon") {
    return { type: "Polygon", coordinates: geom.coordinates.map(ringParaSirgas) };
  }
  if (geom.type === "MultiPolygon") {
    return { type: "MultiPolygon", coordinates: geom.coordinates.map(poly => poly.map(ringParaSirgas)) };
  }
  return geom;
}

function reprojetarGeometriaParaWgs84(geom, srsId) {
  if (!geom) return null;
  const srsEfetivo = srsId || detectarSrsPorCoordenadas(geom);
  if (srsEfetivo === 4326) return geom;

  const sourceProj = `EPSG:${srsEfetivo}`;
  if (typeof proj4 === 'undefined' || !proj4.defs(sourceProj)) {
    return geom;
  }

  const transformCoord = (coord) => {
    const [lon, lat] = proj4(sourceProj, "EPSG:4326", [coord[0], coord[1]]);
    return [lon, lat];
  };

  const transformRing = (ring) => ring.map(transformCoord);

  switch (geom.type) {
    case "Point":
      return { type: "Point", coordinates: transformCoord(geom.coordinates) };
    case "MultiPoint":
      return { type: "MultiPoint", coordinates: geom.coordinates.map(transformCoord) };
    case "LineString":
      return { type: "LineString", coordinates: transformRing(geom.coordinates) };
    case "MultiLineString":
      return { type: "MultiLineString", coordinates: geom.coordinates.map(transformRing) };
    case "Polygon":
      return { type: "Polygon", coordinates: geom.coordinates.map(transformRing) };
    case "MultiPolygon":
      return { type: "MultiPolygon", coordinates: geom.coordinates.map(poly => poly.map(transformRing)) };
    default:
      return geom;
  }
}

function calcularAreaPlanaAnel(anelSirgas) {
  if (!anelSirgas || anelSirgas.length < 3) return 0;
  let soma = 0;
  for (let i = 0; i < anelSirgas.length; i++) {
    const [x1, y1] = anelSirgas[i];
    const [x2, y2] = anelSirgas[(i + 1) % anelSirgas.length];
    soma += (x1 * y2) - (x2 * y1);
  }
  return Math.abs(soma) / 2;
}

function calcularAreaGeometriaSirgas25S(geomSirgas) {
  if (!geomSirgas) return 0;

  if (geomSirgas.type === "Polygon") {
    const rings = geomSirgas.coordinates;
    if (!rings.length) return 0;
    let total = calcularAreaPlanaAnel(rings[0]);
    for (let h = 1; h < rings.length; h++) {
      total -= calcularAreaPlanaAnel(rings[h]);
    }
    return Math.max(0, total);
  }

  if (geomSirgas.type === "MultiPolygon") {
    return geomSirgas.coordinates.reduce((acc, poly) => {
      if (!poly.length) return acc;
      let pArea = calcularAreaPlanaAnel(poly[0]);
      for (let h = 1; h < poly.length; h++) {
        pArea -= calcularAreaPlanaAnel(poly[h]);
      }
      return acc + Math.max(0, pArea);
    }, 0);
  }

  return 0;
}

function extrairPoligonosWgs84(geom) {
  if (!geom) return [];
  if (geom.type === "Polygon") return [geom.coordinates];
  if (geom.type === "MultiPolygon") return geom.coordinates;
  if (geom.type === "GeometryCollection" && Array.isArray(geom.geometries)) {
    return geom.geometries.flatMap(extrairPoligonosWgs84);
  }
  return [];
}

function extrairFeaturesPoligonais(gj) {
  const out = [];
  if (!gj) return out;
  if (gj.type === "FeatureCollection" && Array.isArray(gj.features)) {
    gj.features.forEach(ft => out.push(...extrairFeaturesPoligonais(ft)));
  } else if (gj.type === "Feature" && gj.geometry) {
    extrairPoligonosWgs84(gj.geometry).forEach(coords => {
      out.push({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: coords } });
    });
  } else if (gj.type) {
    extrairPoligonosWgs84(gj).forEach(coords => {
      out.push({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: coords } });
    });
  }
  return out;
}

function pontoEmPoligono(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const intersect = ((yi > pt[1]) !== (yj > pt[1])) &&
      (pt[0] < (xj - xi) * (pt[1] - yi) / ((yj - yi) || 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function pontoEmPoligonoComBuracos(pt, polyRings) {
  if (!polyRings || !polyRings.length) return false;
  if (!pontoEmPoligono(pt, polyRings[0])) return false;
  for (let h = 1; h < polyRings.length; h++) {
    if (pontoEmPoligono(pt, polyRings[h])) return false;
  }
  return true;
}

function calcularIntersecaoUniaoCompleta(featuresWgs84) {
  const polysFeicao = featuresWgs84.flatMap(f => extrairPoligonosWgs84(f.geometry));
  if (!polysFeicao.length) return null;

  const featuresMarinha = [];
  marinhaUnidaLayer.eachLayer(layer => {
    featuresMarinha.push(...extrairFeaturesPoligonais(layer.toGeoJSON()));
  });

  if (!featuresMarinha.length) return null;

  if (typeof window.turf !== 'undefined' && typeof window.turf.intersect === 'function') {
    let areaUniaoTotal = 0;
    const todasPecasUniao = [];

    for (const polyCoords of polysFeicao) {
      const featLote = window.turf.polygon(polyCoords);
      const bboxLote = window.turf.bbox(featLote);
      const pecasIntersecao = [];

      for (const featMarinha of featuresMarinha) {
        const bboxMarinha = window.turf.bbox(featMarinha);
        if (
          bboxMarinha[2] < bboxLote[0] ||
          bboxMarinha[0] > bboxLote[2] ||
          bboxMarinha[3] < bboxLote[1] ||
          bboxMarinha[1] > bboxLote[3]
        ) {
          continue;
        }

        try {
          const inter = window.turf.intersect(window.turf.featureCollection([featLote, featMarinha]));
          if (inter && inter.geometry) {
            pecasIntersecao.push(inter);
          }
        } catch (errInter) {
          console.warn("Aviso na interseção Turf:", errInter);
        }
      }

      if (pecasIntersecao.length > 0) {
        let uniaoDasPecas = pecasIntersecao[0];
        if (pecasIntersecao.length > 1 && typeof window.turf.union === 'function') {
          try {
            uniaoDasPecas = window.turf.union(window.turf.featureCollection(pecasIntersecao)) || {
              type: "FeatureCollection",
              features: pecasIntersecao
            };
          } catch (_) {
            uniaoDasPecas = {
              type: "FeatureCollection",
              features: pecasIntersecao
            };
          }
        }

        const geomsParaArea = uniaoDasPecas.type === "FeatureCollection"
          ? uniaoDasPecas.features.map(f => f.geometry)
          : [uniaoDasPecas.geometry];

        for (const gWgs of geomsParaArea) {
          const gSirgas = converterGeometriaParaSirgas25S(gWgs, 4326);
          areaUniaoTotal += calcularAreaGeometriaSirgas25S(gSirgas);
        }

        if (uniaoDasPecas.type === "FeatureCollection") {
          todasPecasUniao.push(...uniaoDasPecas.features);
        } else {
          todasPecasUniao.push(uniaoDasPecas);
        }
      }
    }

    return {
      areaM2: areaUniaoTotal,
      geojson: todasPecasUniao.length > 0 ? { type: "FeatureCollection", features: todasPecasUniao } : null
    };
  }

  // Contingência caso Turf.js esteja indisponível
  const polysMarinha = featuresMarinha.map(f => f.geometry.coordinates);
  let areaUniaoTotal = 0;

  for (const poly of polysFeicao) {
    const outerRing = poly[0];
    if (!outerRing || outerRing.length < 4) continue;

    let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
    for (const [lon, lat] of outerRing) {
      if (lon < minLon) minLon = lon;
      if (lat < minLat) minLat = lat;
      if (lon > maxLon) maxLon = lon;
      if (lat > maxLat) maxLat = lat;
    }

    const polySirgas = converterGeometriaParaSirgas25S({ type: "Polygon", coordinates: poly }, 4326);
    const areaPolyM2 = calcularAreaGeometriaSirgas25S(polySirgas);
    if (areaPolyM2 <= 0) continue;

    const passos = 100;
    const dx = (maxLon - minLon) / passos;
    const dy = (maxLat - minLat) / passos;
    let pontosNoPoligono = 0;
    let pontosNaUniao = 0;

    for (let ix = 0; ix < passos; ix++) {
      const cx = minLon + (ix + 0.5) * dx;
      for (let iy = 0; iy < passos; iy++) {
        const cy = minLat + (iy + 0.5) * dy;
        const pt = [cx, cy];
        if (!pontoEmPoligonoComBuracos(pt, poly)) continue;
        pontosNoPoligono++;

        if (polysMarinha.some(mPoly => pontoEmPoligonoComBuracos(pt, mPoly))) {
          pontosNaUniao++;
        }
      }
    }

    if (pontosNoPoligono > 0) {
      areaUniaoTotal += areaPolyM2 * (pontosNaUniao / pontosNoPoligono);
    }
  }

  return { areaM2: areaUniaoTotal, geojson: null };
}

// =========================================================================
// GERAÇÃO DE VÉRTICES UTM E MARCADORES NO MAPA
// =========================================================================
function processarGeometriaParaMemorialEMapa(geomSirgas, geomWgs84, startIndex = 1) {
  const tbody = document.getElementById('tbody-vertices');
  let pointIndex = startIndex;

  const processarAnel = (anelSirgas, anelWgs84) => {
    if (!anelSirgas || !anelWgs84 || anelSirgas.length < 2) return;
    const limite = anelSirgas.length - 1;

    for (let i = 0; i < limite; i++) {
      const ptSirgasAtual = anelSirgas[i];
      const ptSirgasProximo = anelSirgas[i + 1];
      const ptWgs84Atual = anelWgs84[i];

      const latlngAtual = [ptWgs84Atual[1], ptWgs84Atual[0]];

      const esteX = ptSirgasAtual[0].toFixed(2);
      const norteY = ptSirgasAtual[1].toFixed(2);
      const deltaX = ptSirgasProximo[0] - ptSirgasAtual[0];
      const deltaY = ptSirgasProximo[1] - ptSirgasAtual[1];
      const distanciaMts = Math.sqrt(deltaX * deltaX + deltaY * deltaY).toFixed(2);
      const azimuteStr = calcularAzimute(deltaX, deltaY);

      const vObj = {
        vertice_id: pointIndex,
        este_x: esteX,
        norte_y: norteY,
        distancia_m: distanciaMts,
        azimute_graus: azimuteStr
      };
      verticesSelecionados.push(vObj);

      const marcador = L.circleMarker(latlngAtual, {
        pane: 'pane_vertices',
        radius: 4,
        fillColor: "#ffffff",
        color: "#0f172a",
        weight: 1.5,
        fillOpacity: 0.95
      });

      marcador.bindTooltip(`<span style="font-size: 10px; font-weight: 700; color: #0f172a;">P${pointIndex}</span>`, {
        direction: 'top',
        offset: [0, -3]
      });

      marcador.bindPopup(`
        <div style="font-size: 12px; line-height: 1.4;">
          <b>Vértice P${pointIndex}</b><br>
          <b>Este (X):</b> ${esteX} m<br>
          <b>Norte (Y):</b> ${norteY} m<br>
          <b>Distância:</b> ${distanciaMts} m<br>
          <b>Azimute:</b> ${azimuteStr}
        </div>
      `);

      marcador.addTo(verticesLayer);

      if (tbody) {
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td>P${vObj.vertice_id}</td>
          <td>${vObj.este_x}</td>
          <td>${vObj.norte_y}</td>
          <td>${vObj.distancia_m}</td>
          <td>${vObj.azimute_graus}</td>
        `;
        tbody.appendChild(tr);
      }

      pointIndex++;
    }
  };

  if (geomSirgas.type === 'Polygon') {
    processarAnel(geomSirgas.coordinates[0], geomWgs84.coordinates[0]);
  } else if (geomSirgas.type === 'MultiPolygon') {
    for (let p = 0; p < geomSirgas.coordinates.length; p++) {
      processarAnel(geomSirgas.coordinates[p][0], geomWgs84.coordinates[p][0]);
    }
  }

  return pointIndex;
}

// =========================================================================
// MOTOR UNIFICADO DE INGESTÃO VETORIAL (.GPKG E .SHP)
// =========================================================================
function registrarCamadasVetoriaisNoMapa(conjuntosCamadas, origemFormato) {
  const allBounds = L.latLngBounds([]);
  let totalAdicionadas = 0;

  for (const conjunto of conjuntosCamadas) {
    const { nomeExibicao, featuresWgs84 } = conjunto;
    if (!featuresWgs84 || !featuresWgs84.length) continue;

    const corItem = VETORIAL_PALETTE[qgisVetorialCounter % VETORIAL_PALETTE.length];
    const itemId = `vec_${++qgisVetorialCounter}`;
    const paneName = `pane_${itemId}`;
    criarPaneCamada(paneName, 425);

    let areaCamadaM2 = 0;
    const geomsSirgasPoligonais = [];
    const geomsWgs84Poligonais = [];
    let codigoDetectado = null;
    let enderecoDetectado = null;

    for (const feat of featuresWgs84) {
      if (!feat || !feat.geometry) continue;
      const gWgs = feat.geometry;
      const gSirgas = converterGeometriaParaSirgas25S(gWgs, 4326);

      areaCamadaM2 += calcularAreaGeometriaSirgas25S(gSirgas);

      if (gSirgas.type === 'Polygon' || gSirgas.type === 'MultiPolygon') {
        geomsSirgasPoligonais.push(gSirgas);
        geomsWgs84Poligonais.push(gWgs);
      }

      const props = feat.properties || {};
      if (!codigoDetectado) {
        codigoDetectado = props.Codi_Lote || props.codi_lote || props.CODI_CART || props.codi_cart || props.rip || props.RIP || props.nome || props.NOME || props.id || props.ID;
      }
      if (!enderecoDetectado) {
        enderecoDetectado = props.Desc_Logr || props.desc_logr || props.endereco || props.ENDERECO || props.logradouro || props.LOGRADOURO;
      }
    }

    // Calcula interseção com Área da União (LPM + LTM)
    let areaUniaoCamadaM2 = 0;
    let geojsonUniaoCamada = null;
    const resUniao = calcularIntersecaoUniaoCompleta(featuresWgs84);
    if (resUniao && typeof resUniao.areaM2 === 'number' && !isNaN(resUniao.areaM2)) {
      areaUniaoCamadaM2 = resUniao.areaM2;
      geojsonUniaoCamada = resUniao.geojson;
    }

    let uniaoLeafletLayer = null;
    if (areaUniaoCamadaM2 > 0.001 && geojsonUniaoCamada) {
      uniaoLeafletLayer = L.geoJSON(geojsonUniaoCamada, {
        pane: 'pane_uniao',
        style: { color: '#7e22ce', weight: 2.5, fillColor: '#a855f7', fillOpacity: 0.65 }
      }).bindTooltip(
        `<b>Área da União (${nomeExibicao}):</b> ${formatarNumeroAreaBr(areaUniaoCamadaM2)} m²`,
        { sticky: true }
      );
      interseccaoLayer.addLayer(uniaoLeafletLayer);
    }

    const layer = L.geoJSON({ type: "FeatureCollection", features: featuresWgs84 }, {
      pane: paneName,
      style: {
        color: corItem.color,
        weight: 3,
        opacity: 1,
        fill: false,
        fillOpacity: 0
      },
      pointToLayer: (feature, latlng) => {
        return L.circleMarker(latlng, {
          pane: paneName,
          radius: 5,
          fillColor: corItem.fillColor,
          color: "#083344",
          weight: 1.5,
          fillOpacity: 0.95
        });
      },
      onEachFeature: (feature, lyr) => {
        const entries = Object.entries(feature.properties || {}).slice(0, 6);
        const info = entries.map(([k, v]) => `<b>${k}:</b> ${v ?? "-"}`).join("<br>");
        const titulo = `<b>${nomeExibicao}</b>${info ? "<br>" + info : ""}`;
        lyr.bindTooltip(titulo, { sticky: true });
      }
    });

    vetorialLayer.addLayer(layer);
    if (layer.getBounds().isValid()) {
      allBounds.extend(layer.getBounds());
    }

    // Adiciona na árvore de camadas estilo QGIS logo abaixo da Área da União
    const idxUniao = qgisLayersState.findIndex(l => l.id === 'uniao');
    const insertAt = idxUniao !== -1 ? idxUniao + 1 : qgisLayersState.length;

    qgisLayersState.splice(insertAt, 0, {
      id: itemId,
      name: nomeExibicao,
      type: 'polygon',
      color: corItem.color,
      fillColor: 'transparent',
      opacity: 1.0,
      visible: true,
      layer: layer,
      pane: paneName,
      removable: true,
      isUserVector: true,
      meta: {
        formato: origemFormato,
        codigo: String(codigoDetectado || nomeExibicao),
        endereco: String(enderecoDetectado || `Arquivo ${origemFormato}`),
        areaTotalM2: areaCamadaM2,
        areaUniaoM2: areaUniaoCamadaM2,
        featuresWgs84: featuresWgs84,
        geomsSirgas: geomsSirgasPoligonais,
        geomsWgs84: geomsWgs84Poligonais,
        uniaoSubLayer: uniaoLeafletLayer
      }
    });

    totalAdicionadas++;
  }

  if (totalAdicionadas === 0) return false;

  if (!map.hasLayer(vetorialLayer)) vetorialLayer.addTo(map);
  if (!map.hasLayer(interseccaoLayer)) interseccaoLayer.addTo(map);
  if (!map.hasLayer(verticesLayer)) verticesLayer.addTo(map);

  recalcularResumoCamadasAtivas();
  sincronizarZIndexCamadasQgis();
  renderizarPainelCamadasQgis();

  const btnLimpar = document.getElementById('btn-limpar-camadas');
  if (btnLimpar) btnLimpar.classList.remove('is-hidden');

  if (window.scrollY !== 0 || window.scrollX !== 0) {
    window.scrollTo(0, 0);
  }

  if (allBounds.isValid()) {
    requestAnimationFrame(() => {
      map.invalidateSize({ animate: false });
      map.fitBounds(allBounds, { padding: [55, 55], maxZoom: 19 });
    });
  }

  return true;
}

function recalcularResumoCamadasAtivas() {
  const camadasUsuario = qgisLayersState.filter(l => l.isUserVector);
  verticesLayer.clearLayers();
  verticesSelecionados = [];

  const tbody = document.getElementById('tbody-vertices');
  if (tbody) tbody.innerHTML = '';

  const btnTabelaAtributos = document.getElementById('btn-tabela-atributos');

  if (!camadasUsuario.length) {
    loteSelecionado = null;
    areaUniaoCalculadaM2 = null;

    const nomeLoteEl = document.getElementById('txt-nome-lote');
    if (nomeLoteEl) nomeLoteEl.innerText = 'Nenhum imóvel carregado';
    const areaEl = document.getElementById('txt-area');
    if (areaEl) areaEl.innerText = '0,00 m²';

    if (tbody) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-table-cell">Envie o arquivo do terreno acima para calcular automaticamente as coordenadas e a área.</td></tr>';
    }
    const btnExportar = document.getElementById('btn-exportar');
    if (btnExportar) btnExportar.disabled = true;
    const btnPlanta = document.getElementById('btn-gerar-planta');
    if (btnPlanta) btnPlanta.disabled = true;
    if (btnTabelaAtributos) btnTabelaAtributos.disabled = true;
    return;
  }

  let areaTotalGeral = 0;
  let areaUniaoGeral = 0;
  let pontoIndexAtual = 1;

  for (const item of camadasUsuario) {
    const m = item.meta;
    areaTotalGeral += m.areaTotalM2 || 0;
    areaUniaoGeral += m.areaUniaoM2 || 0;

    for (let i = 0; i < m.geomsSirgas.length; i++) {
      pontoIndexAtual = processarGeometriaParaMemorialEMapa(m.geomsSirgas[i], m.geomsWgs84[i], pontoIndexAtual);
    }
  }

  const principal = camadasUsuario[0].meta;
  const areaTotalFinal = Number(areaTotalGeral.toFixed(2));
  areaUniaoCalculadaM2 = Number(areaUniaoGeral.toFixed(2));

  loteSelecionado = {
    Codi_Lote: camadasUsuario.length > 1 ? `${camadasUsuario.length} Camadas Vetoriais` : principal.codigo,
    Desc_Logr: camadasUsuario.length > 1 ? camadasUsuario.map(c => c.name).join(', ') : principal.endereco,
    area_m2: areaTotalFinal,
    area_uniao_m2: areaUniaoCalculadaM2
  };

  const nomeLoteEl = document.getElementById('txt-nome-lote');
  if (nomeLoteEl) {
    nomeLoteEl.innerText = camadasUsuario.length > 1
      ? `${camadasUsuario.length} terrenos carregados`
      : `${camadasUsuario[0].name.replace(/\s*\(\.(gpkg|shp)\)$/i, '')}`;
  }

  const totalStr = formatarNumeroAreaBr(areaTotalFinal);
  const uniaoStr = formatarNumeroAreaBr(areaUniaoCalculadaM2);
  const areaEl = document.getElementById('txt-area');
  if (areaEl) {
    areaEl.innerHTML = `
      <span style="display: block;">Total: ${totalStr} m²</span>
      ${areaUniaoCalculadaM2 > 0
        ? `<span style="display: block; color: #a855f7; font-weight: bold; margin-top: 4px;">União: ${uniaoStr} m²</span>`
        : `<span style="display: block; color: #64748b; font-size: 0.85rem; margin-top: 4px; font-style: italic;">Fora da área da União (sem sobreposição)</span>`}
    `;
  }

  const btnExportar = document.getElementById('btn-exportar');
  if (btnExportar) btnExportar.disabled = verticesSelecionados.length === 0;
  const btnPlanta = document.getElementById('btn-gerar-planta');
  if (btnPlanta) btnPlanta.disabled = camadasUsuario.length === 0;
  if (btnTabelaAtributos) btnTabelaAtributos.disabled = false;
}

// =========================================================================
// 1. IMPORTAÇÃO DE GEOPACKAGE (.GPKG)
// =========================================================================
async function carregarArquivosGpkg(event) {
  const files = Array.from(event.target.files || []);
  if (!files.length) return;

  const lblGpkg = document.getElementById('lbl-gpkg');
  if (lblGpkg) lblGpkg.innerText = "Lendo arquivo...";

  try {
    await garantirTurfCarregado();
    if (marinhaProntaPromise) await marinhaProntaPromise;

    const SQL = await initSqlJs({
      locateFile: f => `https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.3/${f}`
    });

    const conjuntos = [];

    for (const file of files) {
      const buffer = await file.arrayBuffer();
      const db = new SQL.Database(new Uint8Array(buffer));

      const resMeta = db.exec(`
        SELECT table_name, column_name, srs_id
        FROM gpkg_geometry_columns;
      `);

      if (!resMeta.length || !resMeta[0].values.length) {
        continue;
      }

      const baseFileName = file.name.replace(/\.gpkg$/i, '');

      for (const [tableName, geomCol, srsId] of resMeta[0].values) {
        const rows = db.exec(`SELECT * FROM "${tableName}";`);
        if (!rows.length) continue;

        const cols = rows[0].columns;
        const geomIdx = cols.indexOf(geomCol);
        const featuresWgs84 = [];

        for (const row of rows[0].values) {
          const blob = row[geomIdx];
          const geojsonGeom = parseGeoPackageWkb(blob);
          if (!geojsonGeom) continue;

          const geomWgs84 = reprojetarGeometriaParaWgs84(geojsonGeom, srsId);
          const props = {};
          cols.forEach((c, idx) => {
            if (idx !== geomIdx) props[c] = row[idx];
          });

          featuresWgs84.push({
            type: "Feature",
            properties: props,
            geometry: geomWgs84
          });
        }

        if (featuresWgs84.length > 0) {
          const nomeExibicao = resMeta[0].values.length > 1
            ? `${baseFileName} - ${tableName} (.gpkg)`
            : `${tableName || baseFileName} (.gpkg)`;

          conjuntos.push({
            nomeExibicao,
            featuresWgs84,
            srsOrigem: srsId
          });
        }
      }
    }

    if (!conjuntos.length || !registrarCamadasVetoriaisNoMapa(conjuntos, "GeoPackage (.gpkg)")) {
      alert("Nenhuma feição vetorial válida foi encontrada no(s) arquivo(s) .gpkg.");
    }
  } catch (err) {
    console.error("Erro ao ler .gpkg:", err);
    alert("Erro ao processar o arquivo .gpkg. Verifique se o ficheiro está íntegro.");
  } finally {
    if (lblGpkg) lblGpkg.innerText = "Enviar .GPKG";
    event.target.value = "";
  }
}

// =========================================================================
// 2. IMPORTAÇÃO DE SHAPEFILE (.ZIP OU ARQUIVOS .SHP / .DBF / .PRJ)
// =========================================================================
function parsePrjParaEpsg(prjTexto) {
  if (!prjTexto || typeof prjTexto !== 'string') return null;
  const up = prjTexto.toUpperCase();

  if (up.includes("SIRGAS_2000") || up.includes("SIRGAS 2000") || up.includes("GRS_1980")) {
    if (up.includes("ZONE_25S") || up.includes("25S") || up.includes("CENTRAL_MERIDIAN\",-33")) return 31985;
    if (up.includes("ZONE_24S") || up.includes("24S") || up.includes("CENTRAL_MERIDIAN\",-39")) return 31984;
    if (up.includes("ZONE_23S") || up.includes("23S") || up.includes("CENTRAL_MERIDIAN\",-45")) return 31983;
    if (!up.includes("PROJECTION")) return 4674;
  }
  if (up.includes("SAD_1969") || up.includes("SOUTH_AMERICAN_1969")) {
    if (up.includes("25S") || up.includes("CENTRAL_MERIDIAN\",-33")) return 29195;
    if (!up.includes("PROJECTION")) return 4618;
  }
  if (up.includes("WGS_1984") || up.includes("GCS_WGS_1984")) {
    if (!up.includes("PROJECTION")) return 4326;
  }
  return null;
}

async function carregarArquivosShp(event) {
  const files = Array.from(event.target.files || []);
  if (!files.length) return;

  const lblShp = document.getElementById('lbl-shp');
  if (lblShp) lblShp.innerText = "Lendo arquivo...";

  try {
    await garantirTurfCarregado();
    await garantirShpjsCarregado();
    if (marinhaProntaPromise) await marinhaProntaPromise;

    const conjuntos = [];
    const zipFiles = files.filter(f => /\.zip$/i.test(f.name));
    const looseFiles = files.filter(f => !/\.zip$/i.test(f.name));

    // A) Processa arquivos .ZIP contendo Shapefiles
    for (const zf of zipFiles) {
      const buf = await zf.arrayBuffer();
      const parsed = await window.shp(buf);
      const colecoes = Array.isArray(parsed) ? parsed : [parsed];
      const baseZipName = zf.name.replace(/\.zip$/i, '');

      for (const fc of colecoes) {
        if (!fc || !Array.isArray(fc.features) || !fc.features.length) continue;

        const featuresWgs84 = fc.features
          .filter(ft => ft && ft.geometry)
          .map(ft => ({
            type: "Feature",
            properties: ft.properties || {},
            geometry: reprojetarGeometriaParaWgs84(ft.geometry, detectarSrsPorCoordenadas(ft.geometry))
          }));

        if (featuresWgs84.length) {
          const nomeCamada = fc.fileName
            ? `${fc.fileName} (.shp)`
            : `${baseZipName} (.shp)`;

          conjuntos.push({
            nomeExibicao: nomeCamada,
            featuresWgs84,
            srsOrigem: 4326
          });
        }
      }
    }

    // B) Processa arquivos soltos selecionados em conjunto (.shp + .dbf + .prj + .cpg)
    if (looseFiles.length > 0) {
      const grupos = new Map();
      for (const f of looseFiles) {
        const match = f.name.match(/^(.*)\.(shp|shx|dbf|prj|cpg)$/i);
        if (!match) continue;
        const base = match[1];
        const ext = match[2].toLowerCase();
        if (!grupos.has(base)) grupos.set(base, {});
        grupos.get(base)[ext] = f;
      }

      for (const [baseName, partes] of grupos.entries()) {
        if (!partes.shp) {
          alert(`Para carregar "${baseName}", selecione o arquivo .shp (junto com .dbf e .prj se disponíveis) ou envie compactado em .zip.`);
          continue;
        }

        const shpBuf = await partes.shp.arrayBuffer();
        const geoms = window.shp.parseShp(shpBuf);

        let dbfRows = [];
        if (partes.dbf) {
          const dbfBuf = await partes.dbf.arrayBuffer();
          const cpgTxt = partes.cpg ? await partes.cpg.text() : undefined;
          dbfRows = window.shp.parseDbf(dbfBuf, cpgTxt);
        }

        let srsDetectado = null;
        if (partes.prj) {
          const prjTxt = await partes.prj.text();
          srsDetectado = parsePrjParaEpsg(prjTxt);
        }

        const featuresWgs84 = [];
        for (let i = 0; i < geoms.length; i++) {
          const rawGeom = geoms[i];
          if (!rawGeom) continue;
          const srsEfetivo = srsDetectado || detectarSrsPorCoordenadas(rawGeom);
          const geomWgs84 = reprojetarGeometriaParaWgs84(rawGeom, srsEfetivo);

          featuresWgs84.push({
            type: "Feature",
            properties: dbfRows[i] || {},
            geometry: geomWgs84
          });
        }

        if (featuresWgs84.length > 0) {
          conjuntos.push({
            nomeExibicao: `${baseName} (.shp)`,
            featuresWgs84,
            srsOrigem: srsDetectado || 31985
          });
        }
      }
    }

    if (!conjuntos.length || !registrarCamadasVetoriaisNoMapa(conjuntos, "Shapefile (.shp)")) {
      alert("Nenhuma feição válida foi encontrada no(s) arquivo(s) Shapefile.");
    }
  } catch (err) {
    console.error("Erro ao ler Shapefile:", err);
    alert("Erro ao processar o Shapefile. Recomendamos compactar os arquivos (.shp, .shx, .dbf, .prj) em um .ZIP ou selecionar todos juntos.");
  } finally {
    if (lblShp) lblShp.innerText = "Enviar .SHP / .ZIP";
    event.target.value = "";
  }
}

function limparTodasCamadasVetoriais() {
  vetorialLayer.clearLayers();
  interseccaoLayer.clearLayers();
  verticesLayer.clearLayers();
  verticesSelecionados = [];
  areaUniaoCalculadaM2 = null;
  loteSelecionado = null;

  qgisLayersState = qgisLayersState.filter(l => !l.isUserVector);
  sincronizarZIndexCamadasQgis();
  renderizarPainelCamadasQgis();
  recalcularResumoCamadasAtivas();
  fecharTabelaAtributos();

  const btnLimpar = document.getElementById('btn-limpar-camadas');
  if (btnLimpar) btnLimpar.classList.add('is-hidden');
}

// =========================================================================
// PARSER BINÁRIO WKB PARA GEOPACKAGE (.GPKG)
// =========================================================================
function parseGeoPackageWkb(blob) {
  if (!blob || !(blob instanceof Uint8Array) || blob.length < 8) return null;
  if (blob[0] !== 0x47 || blob[1] !== 0x50) return null;

  const flags = blob[3];
  const envelopeType = (flags >> 1) & 0x07;
  const envelopeSizes = [0, 32, 48, 48, 64];
  const envBytes = envelopeSizes[envelopeType] ?? 0;
  const wkbOffset = 8 + envBytes;

  if (wkbOffset >= blob.length) return null;
  const view = new DataView(blob.buffer, blob.byteOffset + wkbOffset, blob.byteLength - wkbOffset);
  return readWkbGeometry(view, { offset: 0 });
}

function readWkbGeometry(view, state) {
  const littleEndian = view.getUint8(state.offset++) === 1;
  const rawType = view.getUint32(state.offset, littleEndian);
  state.offset += 4;

  const hasZ = (rawType & 0x80000000) !== 0 || Math.floor(rawType / 1000) === 1 || Math.floor(rawType / 1000) === 3;
  const hasM = (rawType & 0x40000000) !== 0 || Math.floor(rawType / 1000) === 2 || Math.floor(rawType / 1000) === 3;
  const geomType = (rawType & 0x0fffffff) % 1000;

  const readCoord = () => {
    const x = view.getFloat64(state.offset, littleEndian);
    const y = view.getFloat64(state.offset + 8, littleEndian);
    state.offset += 16;
    if (hasZ) state.offset += 8;
    if (hasM) state.offset += 8;
    return [x, y];
  };

  const readRing = () => {
    const numPts = view.getUint32(state.offset, littleEndian);
    state.offset += 4;
    const pts = [];
    for (let i = 0; i < numPts; i++) pts.push(readCoord());
    return pts;
  };

  if (geomType === 1) return { type: "Point", coordinates: readCoord() };
  if (geomType === 2) return { type: "LineString", coordinates: readRing() };
  if (geomType === 3) {
    const numRings = view.getUint32(state.offset, littleEndian);
    state.offset += 4;
    const rings = [];
    for (let i = 0; i < numRings; i++) rings.push(readRing());
    return { type: "Polygon", coordinates: rings };
  }
  if (geomType === 4) {
    const numPts = view.getUint32(state.offset, littleEndian);
    state.offset += 4;
    const coords = [];
    for (let i = 0; i < numPts; i++) {
      const pt = readWkbGeometry(view, state);
      if (pt && pt.type === "Point") coords.push(pt.coordinates);
    }
    return { type: "MultiPoint", coordinates: coords };
  }
  if (geomType === 5) {
    const numLines = view.getUint32(state.offset, littleEndian);
    state.offset += 4;
    const lines = [];
    for (let i = 0; i < numLines; i++) {
      const line = readWkbGeometry(view, state);
      if (line && line.type === "LineString") lines.push(line.coordinates);
    }
    return { type: "MultiLineString", coordinates: lines };
  }
  if (geomType === 6) {
    const numPolys = view.getUint32(state.offset, littleEndian);
    state.offset += 4;
    const polys = [];
    for (let p = 0; p < numPolys; p++) {
      const poly = readWkbGeometry(view, state);
      if (poly && poly.type === "Polygon") polys.push(poly.coordinates);
    }
    return { type: "MultiPolygon", coordinates: polys };
  }
  return null;
}

// =========================================================================
// GERAÇÃO DO MEMORIAL DESCRITIVO (.DOCX)
// =========================================================================
async function gerarMemorialDocx() {
  if (!loteSelecionado || verticesSelecionados.length === 0) return;

  const enderecoFinal = loteSelecionado.Desc_Logr !== 'Desconhecido' && loteSelecionado.Desc_Logr !== '-'
    ? loteSelecionado.Desc_Logr
    : 'Endereço não informado';

  const proprietarioManual = prompt("Digite o nome do Proprietário do imóvel para o Memorial:", "União Federal");
  if (proprietarioManual === null) return;
  const proprietarioFinal = proprietarioManual.trim() || "União Federal";

  const { docx } = window;

  let perimetro = 0;
  verticesSelecionados.forEach(v => {
    perimetro += parseFloat(v.distancia_m || 0);
  });

  const perimetroStr = perimetro.toFixed(2).replace('.', ',');
  const areaStr = (loteSelecionado.area_m2 || 0).toFixed(2).replace('.', ',');

  const meses = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
  const dataHj = new Date();
  const dataStr = `${dataHj.getDate()} de ${meses[dataHj.getMonth()]} de ${dataHj.getFullYear()}`;

  let textoVertices = `Inicia-se a descrição deste perímetro no vértice P${verticesSelecionados[0].vertice_id}, de coordenadas N ${verticesSelecionados[0].norte_y.replace('.', ',')} m e E ${verticesSelecionados[0].este_x.replace('.', ',')} m; `;

  for (let i = 0; i < verticesSelecionados.length; i++) {
    const vAtual = verticesSelecionados[i];
    const vProx = verticesSelecionados[(i + 1) % verticesSelecionados.length];
    const dist = vAtual.distancia_m.replace('.', ',');
    const az = vAtual.azimute_graus.replace(/"/g, "''");

    textoVertices += `deste, segue com os seguintes azimute plano e distância: ${az} e ${dist} m; até o vértice P${vProx.vertice_id}, de coordenadas N ${vProx.norte_y.replace('.', ',')} m e E ${vProx.este_x.replace('.', ',')} m; `;
  }
  textoVertices = textoVertices.slice(0, -2) + ", encerrando esta descrição.";

  let imageBuffer = null;
  try {
    const response = await fetch('./brasao.png');
    if (response.ok) {
      imageBuffer = await response.arrayBuffer();
    }
  } catch (e) {
    console.warn("Imagem brasao.png não encontrada.");
  }

  const docChildren = [];

  if (imageBuffer) {
    docChildren.push(new docx.Paragraph({
      children: [
        new docx.ImageRun({
          data: imageBuffer,
          transformation: { width: 120, height: 120 }
        })
      ],
      alignment: docx.AlignmentType.CENTER,
      spacing: { after: 400 }
    }));
  }

  docChildren.push(
    new docx.Paragraph({ text: "Memorial Descritivo", alignment: docx.AlignmentType.CENTER, bold: true, spacing: { after: 400 } }),
    new docx.Paragraph({ children: [ new docx.TextRun({ text: "Imóvel: ", bold: true }), new docx.TextRun({ text: "Terreno da União" }) ] }),
    new docx.Paragraph({ children: [ new docx.TextRun({ text: "Proprietário: ", bold: true }), new docx.TextRun({ text: proprietarioFinal }) ] }),
    new docx.Paragraph({ children: [ new docx.TextRun({ text: "Endereço: ", bold: true }), new docx.TextRun({ text: enderecoFinal }) ] }),
    new docx.Paragraph({ children: [ new docx.TextRun({ text: "Município/UF: ", bold: true }), new docx.TextRun({ text: "João Pessoa/PB" }) ] }),
    new docx.Paragraph({ children: [ new docx.TextRun({ text: "Perímetro (m): ", bold: true }), new docx.TextRun({ text: perimetroStr }) ] }),
    new docx.Paragraph({ children: [ new docx.TextRun({ text: "Área (m²): ", bold: true }), new docx.TextRun({ text: areaStr }) ] }),
    new docx.Paragraph({ children: [ new docx.TextRun({ text: "RIP / Identificador: ", bold: true }), new docx.TextRun({ text: loteSelecionado.Codi_Lote || '-' }) ] }),
    new docx.Paragraph({ children: [ new docx.TextRun({ text: "NBP: ", bold: true }) ] }),
    new docx.Paragraph({ children: [ new docx.TextRun({ text: "Matrícula: ", bold: true }) ] }),
    new docx.Paragraph({ children: [ new docx.TextRun({ text: "Comarca: ", bold: true }) ] }),
    new docx.Paragraph({ children: [ new docx.TextRun({ text: "Código INCRA: ", bold: true }) ], spacing: { after: 400 } }),
    new docx.Paragraph({ text: "DESCRIÇÃO", alignment: docx.AlignmentType.CENTER, bold: true, spacing: { after: 200 } }),
    new docx.Paragraph({
      children: [ new docx.TextRun({ text: `O imóvel descrito abaixo corresponde a um terreno de ${areaStr} m², localizado à ${enderecoFinal}, no município de João Pessoa/PB, representado na planta , processo SEI: .` }) ],
      alignment: docx.AlignmentType.JUSTIFIED,
      spacing: { after: 200 }
    }),
    new docx.Paragraph({
      children: [ new docx.TextRun({ text: textoVertices }) ],
      alignment: docx.AlignmentType.JUSTIFIED,
      spacing: { after: 400 }
    }),
    new docx.Paragraph({
      children: [ new docx.TextRun({ text: "Todas as coordenadas aqui descritas estão georreferenciadas ao Sistema Geodésico Brasileiro e encontram-se representadas no sistema UTM, referenciadas ao Meridiano Central -33, Fuso 25S, tendo como DATUM SIRGAS 2000. Todos os azimutes e distâncias, área e perímetro foram calculados no plano de projeção UTM." }) ],
      alignment: docx.AlignmentType.JUSTIFIED,
      spacing: { after: 800 }
    }),
    new docx.Paragraph({ text: `João Pessoa, ${dataStr}`, alignment: docx.AlignmentType.RIGHT, spacing: { after: 600 } }),
    new docx.Paragraph({ text: "______________________________________________________", alignment: docx.AlignmentType.CENTER }),
    new docx.Paragraph({ text: "Responsável Técnico", alignment: docx.AlignmentType.CENTER }),
    new docx.Paragraph({ text: "CREA: ", alignment: docx.AlignmentType.CENTER })
  );

  const doc = new docx.Document({
    sections: [{
      properties: { page: { margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 } } },
      children: docChildren
    }]
  });

  const nomeArquivo = (loteSelecionado.Codi_Lote || 'Imovel').replace(/[^a-zA-Z0-9_-]/g, '_');
  docx.Packer.toBlob(doc).then(blob => {
    saveAs(blob, `Memorial_Descritivo_${nomeArquivo}.docx`);
  });
}


// Suporte intuitivo de Arrastar e Soltar (Drag & Drop) na zona de envio
document.addEventListener('DOMContentLoaded', () => {
  const dropZone = document.getElementById('upload-dropzone');
  if (!dropZone) return;

  ['dragenter', 'dragover'].forEach(evtName => {
    dropZone.addEventListener(evtName, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropZone.classList.add('is-dragover');
    });
  });

  ['dragleave', 'drop'].forEach(evtName => {
    dropZone.addEventListener(evtName, (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropZone.classList.remove('is-dragover');
    });
  });

  dropZone.addEventListener('drop', (e) => {
    const files = Array.from(e.dataTransfer?.files || []);
    if (!files.length) return;

    const gpkgFiles = files.filter(f => /\.gpkg$/i.test(f.name));
    const shpFiles = files.filter(f => /\.(zip|shp|shx|dbf|prj|cpg)$/i.test(f.name));

    if (gpkgFiles.length > 0) {
      carregarArquivosGpkg({ target: { files: gpkgFiles, value: '' } });
    }
    if (shpFiles.length > 0) {
      carregarArquivosShp({ target: { files: shpFiles, value: '' } });
    }
    if (gpkgFiles.length === 0 && shpFiles.length === 0) {
      alert('Formato não reconhecido. Envie um arquivo .GPKG, .ZIP ou .SHP.');
    }
  });
});


// =========================================================================
// GERADOR DE PLANTA GEORREFERENCIADA (PRANCHA A4 PAISAGEM - PADRÃO SPU/MGI)
// =========================================================================
var plantaMainMap = null;
var plantaInsetMap = null;
var plantaMainVectors = null;
var plantaInsetVectors = null;
var plantaStreetsLayer = null;
var plantaLegendCustomNames = {};

function ajustarEscalaVisualPlantaA4() {
  const stage = document.getElementById('planta-preview-stage');
  const wrapper = document.getElementById('planta-scale-wrapper');
  const sheet = document.getElementById('planta-a4-sheet');
  if (!stage || !wrapper || !sheet) return;

  const availW = stage.clientWidth - 32;
  const availH = stage.clientHeight - 32;
  const sheetW = sheet.offsetWidth || 1122;
  const sheetH = sheet.offsetHeight || 794;

  const scale = Math.min(1, availW / sheetW, availH / sheetH);
  wrapper.style.transform = scale < 0.99 ? `scale(${scale.toFixed(4)})` : 'none';
}

window.addEventListener('resize', () => {
  const modalEl = document.getElementById('modal-planta-a4');
  if (modalEl && modalEl.classList.contains('is-active')) {
    ajustarEscalaVisualPlantaA4();
  }
});

function abrirGeradorPlantaA4() {
  const camadasUsuario = qgisLayersState.filter(l => l.isUserVector);
  if (!camadasUsuario.length) return;

  const mainWs = document.getElementById('main-workstation');
  const modalEl = document.getElementById('modal-planta-a4');
  if (!modalEl) return;

  // Preenche data atual automaticamente no carimbo se ainda não foi editada
  const outData = document.getElementById('out-planta-data');
  if (outData && !outData.dataset.userEdited) {
    const hoje = new Date();
    const dd = String(hoje.getDate()).padStart(2, '0');
    const mm = String(hoje.getMonth() + 1).padStart(2, '0');
    const yyyy = hoje.getFullYear();
    outData.innerText = `${dd}/${mm}/${yyyy}`;
    outData.addEventListener('input', () => { outData.dataset.userEdited = '1'; }, { once: true });
  }

  // Sugere texto de Dados do Projeto direto no carimbo se ainda não foi editado
  const outDados = document.getElementById('out-planta-dados');
  if (outDados && !outDados.dataset.userEdited) {
    const end = loteSelecionado?.Desc_Logr && !loteSelecionado.Desc_Logr.startsWith('Arquivo ')
      ? loteSelecionado.Desc_Logr
      : 'Endereço não informado, João Pessoa/PB';
    outDados.innerText = `Caracterização do domínio da União sobre a área correspondente ao imóvel situado à ${end}.`;
    outDados.addEventListener('input', () => { outDados.dataset.userEdited = '1'; }, { once: true });
  }

  if (mainWs) mainWs.classList.add('is-hidden-view');
  modalEl.classList.add('is-active');
  renderizarLegendaPlantaA4();

  setTimeout(() => {
    ajustarEscalaVisualPlantaA4();
    inicializarMapasPlantaA4(camadasUsuario, { preservarEnquadramento: true });
    setTimeout(() => {
      ajustarEscalaVisualPlantaA4();
      sincronizarDimensoesPlantaA4();
    }, 200);
  }, 50);
}

function fecharGeradorPlantaA4() {
  const mainWs = document.getElementById('main-workstation');
  const modalEl = document.getElementById('modal-planta-a4');
  if (modalEl) modalEl.classList.remove('is-active');
  if (mainWs) mainWs.classList.remove('is-hidden-view');
  if (map) {
    requestAnimationFrame(() => map.invalidateSize({ animate: false }));
  }
}

function obterItensLegendaPlantaA4() {
  const itensLegenda = [];

  // 1. Camadas carregadas pelo usuário (visíveis)
  const camadasUsuarioVisiveis = qgisLayersState.filter(l => l.isUserVector && l.visible);
  camadasUsuarioVisiveis.forEach(item => {
    const nomePadrao = item.name.replace(/\s*\(\.(gpkg|shp)\)$/i, '');
    const nomeFinal = Object.prototype.hasOwnProperty.call(plantaLegendCustomNames, item.id)
      ? plantaLegendCustomNames[item.id]
      : nomePadrao;
    const corBorda = item.color || '#2563eb';
    const corFill = item.fillColor && item.fillColor !== 'transparent' ? item.fillColor : 'transparent';

    if (item.type === 'line') {
      itensLegenda.push({
        key: item.id,
        defaultLabel: nomePadrao,
        label: nomeFinal,
        symbolHtml: `<span class="sl-sym sl-line" style="background:${corBorda};"></span>`
      });
    } else if (item.type === 'point') {
      itensLegenda.push({
        key: item.id,
        defaultLabel: nomePadrao,
        label: nomeFinal,
        symbolHtml: `<span class="sl-sym sl-point" style="border-color:${corBorda}; background:${corFill};"></span>`
      });
    } else {
      itensLegenda.push({
        key: item.id,
        defaultLabel: nomePadrao,
        label: nomeFinal,
        symbolHtml: `<span class="sl-sym sl-poly" style="border-color:${corBorda}; background:${corFill};"></span>`
      });
    }
  });

  // 2. Camadas de referência da União ativas no painel de camadas
  const lpmState = qgisLayersState.find(l => l.id === 'lpm');
  if (!lpmState || lpmState.visible) {
    itensLegenda.push({
      key: 'lpm',
      defaultLabel: 'Linha LPM',
      label: Object.prototype.hasOwnProperty.call(plantaLegendCustomNames, 'lpm') ? plantaLegendCustomNames.lpm : 'Linha LPM',
      symbolHtml: `<span class="sl-sym sl-line" style="background:#ef4444;"></span>`
    });
  }

  const ltmState = qgisLayersState.find(l => l.id === 'ltm');
  if (!ltmState || ltmState.visible) {
    itensLegenda.push({
      key: 'ltm',
      defaultLabel: 'Linha LTM',
      label: Object.prototype.hasOwnProperty.call(plantaLegendCustomNames, 'ltm') ? plantaLegendCustomNames.ltm : 'Linha LTM',
      symbolHtml: `<span class="sl-sym sl-line" style="background:#facc15;"></span>`
    });
  }

  const uniaoState = qgisLayersState.find(l => l.id === 'uniao');
  if (!uniaoState || uniaoState.visible) {
    itensLegenda.push({
      key: 'uniao',
      defaultLabel: 'Área da União',
      label: Object.prototype.hasOwnProperty.call(plantaLegendCustomNames, 'uniao') ? plantaLegendCustomNames.uniao : 'Área da União',
      symbolHtml: `<span class="sl-sym sl-poly" style="border-color:#7e22ce; background:rgba(168, 85, 247, 0.45);"></span>`
    });
  }

  return itensLegenda;
}

function atualizarNomeLegendaPlantaA4(key, valor) {
  plantaLegendCustomNames[key] = valor;
}

function renderizarLegendaPlantaA4() {
  const ul = document.getElementById('out-planta-legend-list');
  if (!ul) return;

  const itensLegenda = obterItensLegendaPlantaA4();
  ul.innerHTML = itensLegenda.map(it => {
    const texto = (it.label || '').trim() || it.defaultLabel;
    return `
      <li title="Clique no nome para editar na legenda">
        ${it.symbolHtml}
        <span class="stamp-editable" contenteditable="true" spellcheck="false"
              oninput="atualizarNomeLegendaPlantaA4('${escaparHtml(it.key)}', this.innerText)">${escaparHtml(texto)}</span>
      </li>
    `;
  }).join('');
}

function inicializarMapasPlantaA4(camadasUsuario, opcoes = {}) {
  const preservarEnquadramento = Boolean(opcoes.preservarEnquadramento);
  const tinhaMapaMain = Boolean(plantaMainMap);
  const prevCenter = tinhaMapaMain ? plantaMainMap.getCenter() : null;
  const prevZoom = tinhaMapaMain ? plantaMainMap.getZoom() : null;
  const prevInsetCenter = plantaInsetMap ? plantaInsetMap.getCenter() : null;
  const prevInsetZoom = plantaInsetMap ? plantaInsetMap.getZoom() : null;
  if (!plantaMainMap) {
    plantaMainMap = L.map('planta-main-map', {
      zoomControl: true,
      attributionControl: false,
      zoomSnap: 0.25,
      zoomDelta: 0.5
    }).setView([-7.115, -34.863], 17);

    const plantaMainTiles = L.tileLayer('https://{s}.google.com/vt/lyrs=s&x={x}&y={y}&z={z}', {
      subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
      maxZoom: 21,
      keepBuffer: 6,
      updateWhenIdle: false
    });
    plantaMainTiles.on('tileerror', function (ev) {
      const img = ev.tile;
      const coords = ev.coords;
      if (!img || img.dataset.retried) return;
      img.dataset.retried = '1';
      img.src = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${coords.z}/${coords.y}/${coords.x}`;
    });
    plantaMainTiles.addTo(plantaMainMap);

    plantaMainVectors = L.layerGroup().addTo(plantaMainMap);
    plantaStreetsLayer = L.layerGroup().addTo(plantaMainMap);

    plantaMainMap.on('move zoom moveend zoomend resize', () => {
      atualizarGradeUtmPlantaA4();
      atualizarEscalaEGraficoPlantaA4();
    });
  }

  if (!plantaInsetMap) {
    plantaInsetMap = L.map('planta-inset-map', {
      zoomControl: false,
      attributionControl: false,
      dragging: true,
      scrollWheelZoom: true,
      doubleClickZoom: true,
      boxZoom: false
    }).setView([-7.115, -34.863], 14);

    const plantaInsetTiles = L.tileLayer('https://{s}.google.com/vt/lyrs=s&x={x}&y={y}&z={z}', {
      subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
      maxZoom: 19,
      keepBuffer: 6,
      updateWhenIdle: false
    });
    plantaInsetTiles.on('tileerror', function (ev) {
      const img = ev.tile;
      const coords = ev.coords;
      if (!img || img.dataset.retried) return;
      img.dataset.retried = '1';
      img.src = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${coords.z}/${coords.y}/${coords.x}`;
    });
    plantaInsetTiles.addTo(plantaInsetMap);

    plantaInsetVectors = L.layerGroup().addTo(plantaInsetMap);
  }

  plantaMainMap.invalidateSize();
  plantaInsetMap.invalidateSize();

  plantaMainVectors.clearLayers();
  plantaInsetVectors.clearLayers();

  const boundsLote = L.latLngBounds([]);

  // Renderiza da base (último índice) para o topo (índice 0) respeitando ordem, visibilidade e opacidade do painel Camadas
  const ordemReversa = [...qgisLayersState].reverse();
  ordemReversa.forEach(item => {
    if (!item.visible) return;
    const op = typeof item.opacity === 'number' ? item.opacity : 0.7;

    if (item.id === 'uniao') {
      interseccaoLayer.eachLayer(lyr => {
        const gj = lyr.toGeoJSON();
        L.geoJSON(gj, {
          style: {
            color: item.color || '#7e22ce',
            weight: 1.5,
            opacity: Math.max(0.25, op),
            fillColor: item.fillColor || '#a855f7',
            fillOpacity: op
          }
        }).addTo(plantaMainVectors);

        L.geoJSON(gj, {
          style: {
            color: item.color || '#7e22ce',
            weight: 1,
            opacity: Math.max(0.25, op),
            fillColor: item.fillColor || '#a855f7',
            fillOpacity: op
          }
        }).addTo(plantaInsetVectors);
      });
    } else if (item.id === 'lpm') {
      lpmLayer.eachLayer(lyr => {
        L.geoJSON(lyr.toGeoJSON(), {
          style: { color: item.color || '#ef4444', weight: 2, opacity: op }
        }).addTo(plantaMainVectors);
      });
    } else if (item.id === 'ltm') {
      ltmLayer.eachLayer(lyr => {
        L.geoJSON(lyr.toGeoJSON(), {
          style: { color: item.color || '#facc15', weight: 2, opacity: op }
        }).addTo(plantaMainVectors);
      });
    } else if (item.isUserVector && item.meta && item.meta.featuresWgs84) {
      const fc = { type: 'FeatureCollection', features: item.meta.featuresWgs84 };
      const corCamada = item.color || '#2563eb';

      const mainLotLayer = L.geoJSON(fc, {
        style: {
          color: corCamada,
          weight: 2.6,
          opacity: op,
          fill: false,
          fillOpacity: 0
        }
      }).addTo(plantaMainVectors);

      L.geoJSON(fc, {
        style: {
          color: corCamada,
          weight: 2,
          opacity: op,
          fillColor: corCamada,
          fillOpacity: Math.min(0.45, op * 0.45)
        }
      }).addTo(plantaInsetVectors);

      if (mainLotLayer.getBounds().isValid()) {
        boundsLote.extend(mainLotLayer.getBounds());
      }
    }
  });

  if (preservarEnquadramento && tinhaMapaMain && prevCenter && typeof prevZoom === 'number') {
    plantaMainMap.setView(prevCenter, prevZoom, { animate: false });
    if (plantaInsetMap && prevInsetCenter && typeof prevInsetZoom === 'number') {
      plantaInsetMap.setView(prevInsetCenter, prevInsetZoom, { animate: false });
    }
  } else if (boundsLote.isValid()) {
    plantaMainMap.fitBounds(boundsLote, { padding: [75, 75], maxZoom: 19 });
    const center = boundsLote.getCenter();
    plantaInsetMap.setView(center, Math.max(12, plantaMainMap.getZoom() - 3));
  }

  atualizarGradeUtmPlantaA4();
  atualizarEscalaEGraficoPlantaA4();
}

function obterMetrosPorPixelNoMapaA4() {
  if (!plantaMainMap) return 0.1;
  const center = plantaMainMap.getCenter();
  const zoom = plantaMainMap.getZoom();
  return (156543.03392 * Math.cos(center.lat * Math.PI / 180)) / Math.pow(2, zoom);
}

function aplicarEscalaPlantaA4() {
  if (!plantaMainMap) return;
  const sel = document.getElementById('planta-select-escala');
  if (!sel || sel.value === 'auto') {
    atualizarEscalaEGraficoPlantaA4();
    return;
  }

  const denominadorDesejado = Number(sel.value);
  if (!denominadorDesejado || denominadorDesejado <= 0) return;

  const metrosPorPixelAlvo = denominadorDesejado * (0.0254 / 96);
  const center = plantaMainMap.getCenter();
  const zoomCalculado = Math.log2(
    (156543.03392 * Math.cos(center.lat * Math.PI / 180)) / metrosPorPixelAlvo
  );

  plantaMainMap.setZoom(zoomCalculado);
}

function atualizarEscalaEGraficoPlantaA4() {
  if (!plantaMainMap) return;
  const mPerPx = obterMetrosPorPixelNoMapaA4();
  const sel = document.getElementById('planta-select-escala');
  const outEscala = document.getElementById('out-planta-escala');

  let escalaNum;
  if (sel && sel.value !== 'auto') {
    escalaNum = Number(sel.value);
  } else {
    const rawScale = mPerPx / (0.0254 / 96);
    escalaNum = Math.max(50, Math.round(rawScale / 10) * 10);
  }

  if (outEscala) {
    outEscala.innerText = `1/${escalaNum.toLocaleString('pt-BR')}`;
  }

  const passosMetros = [2, 5, 10, 20, 25, 50, 100, 200, 500, 1000];
  const alvoPxPorBloco = 22;
  const metrosIdealPorBloco = alvoPxPorBloco * mPerPx;
  let stepM = passosMetros[0];
  for (const p of passosMetros) {
    if (Math.abs(p - metrosIdealPorBloco) < Math.abs(stepM - metrosIdealPorBloco)) {
      stepM = p;
    }
  }

  const larguraTotalPx = Math.round((stepM * 6) / mPerPx);
  const scalebarEl = document.getElementById('planta-scalebar');
  if (scalebarEl) {
    scalebarEl.style.width = `${Math.max(96, Math.min(240, larguraTotalPx))}px`;
  }

  const lbl0 = document.getElementById('sb-lbl-0');
  const lbl1 = document.getElementById('sb-lbl-1');
  const lbl2 = document.getElementById('sb-lbl-2');
  const lbl3 = document.getElementById('sb-lbl-3');
  if (lbl0) lbl0.innerText = String(stepM * 2);
  if (lbl1) lbl1.innerText = '0';
  if (lbl2) lbl2.innerText = String(stepM * 2);
  if (lbl3) lbl3.innerText = `${stepM * 4} m`;
}

function atualizarGradeUtmPlantaA4() {
  if (!plantaMainMap || typeof proj4 === 'undefined') return;

  const svg = document.getElementById('planta-utm-grid-svg');
  const topStrip = document.getElementById('a4-coord-top');
  const bottomStrip = document.getElementById('a4-coord-bottom');
  const leftStrip = document.getElementById('a4-coord-left');
  const rightStrip = document.getElementById('a4-coord-right');
  if (!svg || !topStrip || !bottomStrip || !leftStrip || !rightStrip) return;

  const size = plantaMainMap.getSize();
  const w = size.x;
  const h = size.y;
  if (!w || !h) return;

  const nw = plantaMainMap.containerPointToLatLng([0, 0]);
  const ne = plantaMainMap.containerPointToLatLng([w, 0]);
  const sw = plantaMainMap.containerPointToLatLng([0, h]);
  const se = plantaMainMap.containerPointToLatLng([w, h]);

  const utmNW = proj4('EPSG:4326', 'EPSG:31985', [nw.lng, nw.lat]);
  const utmNE = proj4('EPSG:4326', 'EPSG:31985', [ne.lng, ne.lat]);
  const utmSW = proj4('EPSG:4326', 'EPSG:31985', [sw.lng, sw.lat]);
  const utmSE = proj4('EPSG:4326', 'EPSG:31985', [se.lng, se.lat]);

  const minE = Math.min(utmNW[0], utmSW[0]);
  const maxE = Math.max(utmNE[0], utmSE[0]);
  const minN = Math.min(utmSW[1], utmSE[1]);
  const maxN = Math.max(utmNW[1], utmNE[1]);

  const spanE = maxE - minE;
  const intervalos = [25, 50, 100, 200, 250, 500, 1000, 2000, 5000];
  let step = intervalos[0];
  for (const cand of intervalos) {
    if (spanE / cand >= 1.5 && spanE / cand <= 5.5) {
      step = cand;
      break;
    }
  }
  if (spanE / step > 6) step = 5000;

  const startE = Math.ceil(minE / step) * step;
  const startN = Math.ceil(minN / step) * step;

  let svgLines = '';
  let topHtml = '';
  let bottomHtml = '';
  let leftHtml = '';
  let rightHtml = '';

  for (let e = startE; e <= maxE; e += step) {
    const [lonTop, latTop] = proj4('EPSG:31985', 'EPSG:4326', [e, maxN]);
    const [lonBot, latBot] = proj4('EPSG:31985', 'EPSG:4326', [e, minN]);
    const ptTop = plantaMainMap.latLngToContainerPoint([latTop, lonTop]);
    const ptBot = plantaMainMap.latLngToContainerPoint([latBot, lonBot]);

    if (ptTop.x >= 18 && ptTop.x <= w - 18) {
      svgLines += `<line x1="${ptTop.x.toFixed(1)}" y1="0" x2="${ptBot.x.toFixed(1)}" y2="${h}" stroke="rgba(255,255,255,0.45)" stroke-width="0.9" />`;
      const labelTxt = e.toFixed(3);
      topHtml += `<span class="a4-coord-label-h" style="left:${ptTop.x.toFixed(1)}px;">${labelTxt}</span>`;
      bottomHtml += `<span class="a4-coord-label-h" style="left:${ptBot.x.toFixed(1)}px;">${labelTxt}</span>`;
    }
  }

  for (let n = startN; n <= maxN; n += step) {
    const [lonLeft, latLeft] = proj4('EPSG:31985', 'EPSG:4326', [minE, n]);
    const [lonRight, latRight] = proj4('EPSG:31985', 'EPSG:4326', [maxE, n]);
    const ptLeft = plantaMainMap.latLngToContainerPoint([latLeft, lonLeft]);
    const ptRight = plantaMainMap.latLngToContainerPoint([latRight, lonRight]);

    if (ptLeft.y >= 18 && ptLeft.y <= h - 18) {
      svgLines += `<line x1="0" y1="${ptLeft.y.toFixed(1)}" x2="${w}" y2="${ptRight.y.toFixed(1)}" stroke="rgba(255,255,255,0.45)" stroke-width="0.9" />`;
      const labelTxt = n.toFixed(3);
      leftHtml += `<span class="a4-coord-label-v-left" style="top:${ptLeft.y.toFixed(1)}px;">${labelTxt}</span>`;
      rightHtml += `<span class="a4-coord-label-v-right" style="top:${ptRight.y.toFixed(1)}px;">${labelTxt}</span>`;
    }
  }

  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.innerHTML = svgLines;
  topStrip.innerHTML = topHtml;
  bottomStrip.innerHTML = bottomHtml;
  leftStrip.innerHTML = leftHtml;
  rightStrip.innerHTML = rightHtml;
}

function criarMarcadorTextoMapaA4(latlng, textoInicial) {
  const montarIcone = (txt) => L.divIcon({
    className: 'planta-street-label',
    html: `<span class="planta-street-label-text">${escaparHtml(txt)}</span>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0]
  });

  const marker = L.marker(latlng, { icon: montarIcone(textoInicial), draggable: true });
  marker.bindTooltip('Arraste para mover · Clique para editar ou remover', {
    direction: 'top',
    offset: [0, -10]
  });
  marker.on('click', () => {
    const novo = prompt('Edite o texto no mapa (ou deixe em branco para remover):', textoInicial);
    if (novo === null) return;
    const limpo = novo.trim();
    if (!limpo) {
      plantaStreetsLayer.removeLayer(marker);
    } else {
      textoInicial = limpo;
      marker.setIcon(montarIcone(limpo));
    }
  });
  return marker;
}

function recentrarMapaPlantaA4() {
  if (!plantaMainMap || !plantaMainVectors) return;
  const bounds = obterBoundsDeLayerGroup(plantaMainVectors);
  if (bounds && bounds.isValid()) {
    plantaMainMap.fitBounds(bounds, { padding: [75, 75], maxZoom: 19 });
    if (plantaInsetMap) {
      plantaInsetMap.setView(bounds.getCenter(), Math.max(12, plantaMainMap.getZoom() - 3));
    }
  }
}

async function buscarNomesRuasPlantaA4() {
  if (!plantaMainMap || !plantaStreetsLayer) return;
  const btn = document.getElementById('btn-buscar-ruas');
  if (btn) {
    btn.classList.add('is-loading');
    btn.disabled = true;
  }

  try {
    const b = plantaMainMap.getBounds();
    const bbox = `${b.getSouth()},${b.getWest()},${b.getNorth()},${b.getEast()}`;
    const query = `[out:json][timeout:10];way["highway"]["name"](${bbox});out center;`;
    const resp = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      body: query
    });
    if (!resp.ok) throw new Error('Falha ao consultar OpenStreetMap');
    const data = await resp.json();

    const nomesUsados = new Set();
    (data.elements || []).forEach(el => {
      const nome = el.tags && el.tags.name;
      if (!nome || nomesUsados.has(nome) || !el.center) return;
      nomesUsados.add(nome);

      criarMarcadorTextoMapaA4([el.center.lat, el.center.lon], nome).addTo(plantaStreetsLayer);
    });

    if (nomesUsados.size === 0) {
      alert('Nenhuma rua nomeada encontrada nesta área. Use "+ Texto no Mapa" para escrever manualmente.');
    }
  } catch (err) {
    console.warn('Erro ao buscar ruas:', err);
    alert('Não foi possível buscar os nomes das ruas agora. Use "+ Texto no Mapa" para inserir manualmente.');
  } finally {
    if (btn) {
      btn.classList.remove('is-loading');
      btn.disabled = false;
    }
  }
}

function adicionarRotuloRuaPrompt() {
  if (!plantaMainMap || !plantaStreetsLayer) return;
  const texto = prompt('Digite o nome da rua ou observação para colocar no mapa:', 'Rua ');
  if (!texto || !texto.trim()) return;
  const center = plantaMainMap.getCenter();
  criarMarcadorTextoMapaA4(center, texto.trim()).addTo(plantaStreetsLayer);
}

function limparRotulosRuasPlanta() {
  if (plantaStreetsLayer) {
    plantaStreetsLayer.clearLayers();
  }
}

function sincronizarDimensoesPlantaA4() {
  if (plantaMainMap) {
    plantaMainMap.invalidateSize({ animate: false });
    atualizarGradeUtmPlantaA4();
    atualizarEscalaEGraficoPlantaA4();
  }
  if (plantaInsetMap) {
    plantaInsetMap.invalidateSize({ animate: false });
  }
}

window.addEventListener('beforeprint', sincronizarDimensoesPlantaA4);
window.addEventListener('afterprint', () => {
  requestAnimationFrame(sincronizarDimensoesPlantaA4);
});

function imprimirPlantaA4() {
  if (document.activeElement && document.activeElement.blur) {
    document.activeElement.blur();
  }
  sincronizarDimensoesPlantaA4();
  setTimeout(() => {
    sincronizarDimensoesPlantaA4();
    window.print();
  }, 120);
}
