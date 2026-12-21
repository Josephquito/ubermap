import { DecimalPipe } from '@angular/common';
import { AfterViewInit, Component, HostListener, computed, effect, signal } from '@angular/core';
import * as L from 'leaflet';
import { HeatLayer } from 'leaflet.heat';
import { importLibrary, setOptions } from '@googlemaps/js-api-loader';
import { GoogleMapsOverlay } from '@deck.gl/google-maps';
import { HeatmapLayer } from '@deck.gl/aggregation-layers';

type Pt = [number, number];
type Extremo = 'o' | 'd';

export interface Perfil { id: string; nombre: string }

export interface Viaje {
  id: string;
  perfil?: string;
  servicio?: string | null;
  fecha: string;
  duracionMin: number;
  km: number;
  origen: string;
  destino: string;
  zona: string;
  zonaDestino: string;
  ganancia: number;
  bruto: number | null;
  oLat: number | null; oLon: number | null;
  dLat: number | null; dLon: number | null;
  manualO?: boolean; manualD?: boolean;
}

interface PuntoGps { ts: string; lat: number; lon: number; v: number | null }

/** Borrador de una ruta: se edita en memoria y solo se persiste con "Guardar ruta". */
interface Borrador { o: Pt | null; d: Pt | null; oMan: boolean; dMan: boolean }

const DIAS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const CUENCA: L.LatLngTuple = [-2.9001, -79.0059];
const GRADIENTE = { 0.25: '#fde68a', 0.5: '#f59e0b', 0.75: '#ea580c', 1: '#b91c1c' };

@Component({
  selector: 'app-root',
  imports: [DecimalPipe],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements AfterViewInit {
  readonly dias = DIAS;

  sesion = signal<'cargando' | 'login' | 'ok' | 'error'>('cargando');
  ubicando = signal<number | null>(null); // direcciones que faltan por buscar (null = nada en curso)
  pinError = signal('');
  pinTxt = signal('');
  pinEnviando = signal(false);
  perfiles = signal<Perfil[]>([]);
  perfilSel = signal<string>('todos'); // id de perfil o 'todos'
  todos = signal<Viaje[]>([]);
  viajes = computed(() => (this.perfilSel() === 'todos' ? this.todos() : this.todos().filter((v) => v.perfil === this.perfilSel())));
  esTodos = computed(() => this.perfilSel() === 'todos');
  porPerfil = computed(() =>
    this.perfiles().map((p) => {
      const v = this.todos().filter((x) => x.perfil === p.id);
      const gan = sum(v.map((x) => x.ganancia)), km = sum(v.map((x) => x.km)), h = sum(v.map((x) => x.duracionMin)) / 60;
      return { ...p, n: v.length, gan, porKm: km ? gan / km : 0, porHora: h ? gan / h : 0 };
    }),
  );
  vista = signal<'calor' | 'marcar'>('calor');

  // --- mapa de calor ---
  punto = signal<'origen' | 'destino'>('origen');
  peso = signal<'viajes' | 'ganancia'>('viajes');
  diaSel = signal<number | null>(null);
  horaSel = signal<number | null>(null);

  // --- marcado de rutas (borrador) ---
  listaFiltro = signal<'todos' | 'pendientes' | 'marcados'>('pendientes');
  editId = signal<string | null>(null);
  borrador = signal<Borrador | null>(null);
  activo = signal<Extremo>('o');
  sucio = signal(false);
  guardando = signal(false);
  error = signal('');
  aviso = signal('');

  // --- mi ubicación ---
  yo = signal<{ lat: number; lon: number; prec: number } | null>(null);
  yoBuscando = signal(false);
  yoError = signal('');
  private yoWatch: number | null = null;
  private yoCentrado = false;
  private gYo?: google.maps.marker.AdvancedMarkerElement;
  private gYoCirculo?: google.maps.Circle;
  private lYo?: L.LayerGroup;

  /** Zonas calientes (según Recogidas/Destinos y los filtros activos) ordenadas por cercanía a mi ubicación. */
  zonasCerca = computed(() => {
    const me = this.yo();
    if (!me) return [];
    const m = new Map<string, { n: number; gan: number; la: number; lo: number }>();
    for (const v of this.filtrados()) {
      const org = this.punto() === 'origen';
      const lat = org ? v.oLat : v.dLat, lon = org ? v.oLon : v.dLon, z = org ? v.zona : v.zonaDestino;
      if (lat === null || lon === null || z === '(sin dirección)') continue;
      const a = m.get(z) ?? { n: 0, gan: 0, la: 0, lo: 0 };
      a.n++; a.gan += v.ganancia; a.la += lat; a.lo += lon;
      m.set(z, a);
    }
    const zonas = [...m.entries()].map(([zona, a]) => {
      const lat = a.la / a.n, lon = a.lo / a.n;
      return { zona, n: a.n, porViaje: a.gan / a.n, lat, lon, km: distKm(me, { lat, lon }) };
    });
    const max = Math.max(1, ...zonas.map((z) => z.n));
    const calientes = zonas.filter((z) => z.n >= Math.max(2, Math.ceil(max * 0.3)));
    return (calientes.length >= 3 ? calientes : zonas).sort((a, b) => a.km - b.km).slice(0, 4);
  });

  // --- recorrido GPS (Overland) ---
  gpsOn = signal(false);
  gpsDias = signal<{ dia: string; n: number }[]>([]);
  gpsDia = signal('');
  gpsPuntos = signal<PuntoGps[]>([]);
  gpsCargando = signal(false);

  private marcadores = L.layerGroup();
  private mapa!: L.Map;
  private capa?: L.Layer;
  /** Google Maps si hay clave; si no, Leaflet. */
  private g?: google.maps.Map;
  private gOverlay?: GoogleMapsOverlay;
  private gMarcas: google.maps.marker.AdvancedMarkerElement[] = [];
  private gRuta?: google.maps.Polyline;
  private lRuta?: L.Polyline;
  private mapaListo = signal(false);
  usaGoogle = signal(false);
  private avisoTimer?: ReturnType<typeof setTimeout>;

  editando = computed(() => this.viajes().find((v) => v.id === this.editId()) ?? null);
  ordenados = computed(() => [...this.viajes()].sort((a, b) => (b.fecha ?? '').localeCompare(a.fecha ?? '')));
  lista = computed(() => {
    const f = this.listaFiltro();
    return this.ordenados().filter((v) => f === 'todos' || (f === 'marcados' ? this.confirmada(v) : !this.confirmada(v)));
  });
  confirmadas = computed(() => this.viajes().filter((v) => this.confirmada(v)).length);
  puedeGuardar = computed(() => {
    const b = this.borrador();
    return !!b && !!b.o && !!b.d && !this.guardando() && (this.sucio() || !this.confirmada(this.editando()!));
  });

  filtrados = computed(() =>
    this.viajes().filter((v) => {
      if (this.diaSel() === null && this.horaSel() === null) return true;
      const f = this.fecha(v);
      if (!f) return false;
      if (this.diaSel() !== null && this.dow(f) !== this.diaSel()) return false;
      if (this.horaSel() !== null && f.getHours() !== this.horaSel()) return false;
      return true;
    }),
  );

  resumen = computed(() => {
    const v = this.filtrados();
    const n = v.length;
    const gan = sum(v.map((x) => x.ganancia));
    const km = sum(v.map((x) => x.km));
    const h = sum(v.map((x) => x.duracionMin)) / 60;
    return { n, gan, km, h, porKm: km ? gan / km : 0, porHora: h ? gan / h : 0, promedio: n ? gan / n : 0 };
  });

  porZona = computed(() => {
    const m = new Map<string, { n: number; gan: number; km: number; h: number }>();
    for (const v of this.filtrados()) {
      const z = this.punto() === 'origen' ? v.zona : v.zonaDestino;
      const a = m.get(z) ?? { n: 0, gan: 0, km: 0, h: 0 };
      a.n++; a.gan += v.ganancia; a.km += v.km; a.h += v.duracionMin / 60;
      m.set(z, a);
    }
    return [...m.entries()]
      .map(([zona, a]) => ({ zona, ...a, porKm: a.km ? a.gan / a.km : 0, porHora: a.h ? a.gan / a.h : 0 }))
      .sort((a, b) => b.n - a.n || b.gan - a.gan)
      .slice(0, 12);
  });

  /** Estadísticas por día y por hora (todos los viajes con fecha, sin el filtro de día/hora). */
  porDia = computed(() => this.agrupar(7, (f) => this.dow(f)));
  porHora = computed(() => this.agrupar(24, (f) => f.getHours()));
  maxDia = computed(() => Math.max(1, ...this.porDia().map((d) => d.n)));
  maxHora = computed(() => Math.max(1, ...this.porHora().map((d) => d.n)));

  constructor() {
    effect(() => { this.mapaListo(); this.dibujar(this.filtrados(), this.punto(), this.peso(), this.vista()); });
    effect(() => { this.mapaListo(); this.pintarMarcadores(this.vista() === 'marcar' ? this.borrador() : null, this.activo()); });
    effect(() => { this.mapaListo(); this.pintarYo(this.yo()); });
    effect(() => { this.mapaListo(); this.pintarRuta(this.gpsOn() ? this.gpsPuntos() : []); });
  }

  async ngAfterViewInit() {
    await this.cargar();
    if (this.sesion() === 'ok' && (await this.iniciarGoogle())) return;
    this.iniciarLeaflet();
  }

  /** Pide la clave a /api/config y arma Google Maps. Devuelve false si no hay clave o falla (se usa Leaflet). */
  private async iniciarGoogle(): Promise<boolean> {
    try {
      const r = await fetch('/api/config', { cache: 'no-store' });
      const { mapsKey } = (await r.json()) as { mapsKey: string | null };
      if (!mapsKey) return false;
      setOptions({ key: mapsKey, v: 'weekly' });
      const { Map } = (await importLibrary('maps')) as google.maps.MapsLibrary;
      await importLibrary('marker');
      this.g = new Map(document.getElementById('mapa')!, {
        center: { lat: CUENCA[0], lng: CUENCA[1] },
        zoom: 13,
        minZoom: 11,
        mapId: 'DEMO_MAP_ID',
        renderingType: google.maps.RenderingType.RASTER, // el modo vectorial (3D, inclinación) pesa mucho y no se usa
        tilt: 0,
        headingInteractionEnabled: false,
        tiltInteractionEnabled: false,
        clickableIcons: false,
        gestureHandling: 'greedy',
        mapTypeControl: true,
        streetViewControl: false,
        fullscreenControl: false,
        restriction: { latLngBounds: { south: -3.1, north: -2.7, west: -79.25, east: -78.8 }, strictBounds: false },
      });
      this.gOverlay = new GoogleMapsOverlay({ layers: [], interleaved: false, useDevicePixels: 1 }) // 1x: en retina dibuja 4 veces menos píxeles;
      this.gOverlay.setMap(this.g);
      this.g.addListener('click', (e: google.maps.MapMouseEvent) => e.latLng && this.clicMapa(e.latLng.lat(), e.latLng.lng()));
      this.usaGoogle.set(true);
      this.mapaListo.set(true);
      return true;
    } catch (e) {
      console.error('Google Maps no cargó; se usa Leaflet.', e);
      return false;
    }
  }

  private iniciarLeaflet() {
    this.mapa = L.map('mapa', {
      center: CUENCA,
      zoom: 13,
      minZoom: 11,
      maxBounds: [[-3.1, -79.25], [-2.7, -78.8]],
      zoomControl: false,
    });
    L.control.zoom({ position: 'topright' }).addTo(this.mapa);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(this.mapa);
    this.marcadores.addTo(this.mapa);
    this.mapa.on('click', (e: L.LeafletMouseEvent) => this.clicMapa(e.latlng.lat, e.latlng.lng));
    this.mapaListo.set(true);
  }

  // ---------- mi ubicación ----------
  alternarYo() {
    if (this.yoWatch !== null || this.yo()) {
      if (this.yoWatch !== null) navigator.geolocation.clearWatch(this.yoWatch);
      this.yoWatch = null; this.yo.set(null); this.yoBuscando.set(false); this.yoError.set(''); this.yoCentrado = false;
      return;
    }
    if (!navigator.geolocation) { this.usarUltimoOverland('Este navegador no tiene ubicación.'); return; }
    this.yoBuscando.set(true); this.yoError.set('');
    this.yoWatch = navigator.geolocation.watchPosition(
      (p) => {
        this.yoBuscando.set(false);
        this.yo.set({ lat: p.coords.latitude, lon: p.coords.longitude, prec: p.coords.accuracy });
        if (!this.yoCentrado) { this.yoCentrado = true; this.irAPunto(p.coords.latitude, p.coords.longitude, 14); }
      },
      (e) => {
        this.yoBuscando.set(false);
        if (this.yoWatch !== null) navigator.geolocation.clearWatch(this.yoWatch);
        this.yoWatch = null;
        const motivo = e.code === 1
          ? 'El navegador no tiene permiso de ubicación para este sitio (candado de la barra de direcciones → Ubicación → Permitir).'
          : 'El navegador no pudo obtener tu ubicación (en Brave: Ajustes → Privacidad → "Usar servicios de Google para ubicación").';
        this.usarUltimoOverland(motivo);
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
  }

  /** Si el navegador no da la ubicación, se usa el último punto GPS recibido de Overland. */
  private async usarUltimoOverland(motivo: string) {
    try {
      const r = await fetch(`/api/puntos?perfil=${encodeURIComponent(this.perfilSel())}`, { cache: 'no-store' });
      const { ultimo } = (await r.json()) as { ultimo: { ts: string; lat: number; lon: number } | null };
      const min = ultimo ? (Date.now() - new Date(ultimo.ts).getTime()) / 60000 : Infinity;
      if (ultimo && min < 120) {
        this.yo.set({ lat: ultimo.lat, lon: ultimo.lon, prec: 20 });
        this.yoError.set(`${motivo} Mostrando tu última posición de Overland (hace ${Math.round(min)} min).`);
        this.irAPunto(ultimo.lat, ultimo.lon, 14);
        return;
      }
    } catch { /* sin red */ }
    this.yoError.set(motivo);
  }

  centrarYo() { const y = this.yo(); if (y) this.irAPunto(y.lat, y.lon, 15); }

  irAPunto(lat: number, lon: number, zoom = 15) {
    if (this.g) { this.g.panTo({ lat, lng: lon }); this.g.setZoom(zoom); }
    else this.mapa?.setView([lat, lon], zoom);
  }

  private pintarYo(y: { lat: number; lon: number; prec: number } | null) {
    if (!this.mapaListo()) return;
    if (this.g) {
      if (!y) { if (this.gYo) this.gYo.map = null; this.gYo = undefined; this.gYoCirculo?.setMap(null); this.gYoCirculo = undefined; return; }
      const pos = { lat: y.lat, lng: y.lon };
      if (!this.gYo) {
        const el = document.createElement('div'); el.className = 'yo-punto';
        this.gYo = new google.maps.marker.AdvancedMarkerElement({ map: this.g, position: pos, content: el, zIndex: 999 });
        this.gYoCirculo = new google.maps.Circle({ map: this.g, center: pos, radius: y.prec, strokeColor: '#2563eb', strokeOpacity: 0.3, strokeWeight: 1, fillColor: '#2563eb', fillOpacity: 0.1, clickable: false });
      } else { this.gYo.position = pos; this.gYoCirculo!.setCenter(pos); this.gYoCirculo!.setRadius(y.prec); }
    } else if (this.mapa) {
      this.lYo?.remove(); this.lYo = undefined;
      if (!y) return;
      this.lYo = L.layerGroup([
        L.circle([y.lat, y.lon], { radius: y.prec, color: '#2563eb', weight: 1, fillOpacity: 0.1 }),
        L.circleMarker([y.lat, y.lon], { radius: 8, color: '#fff', weight: 3, fillColor: '#2563eb', fillOpacity: 1 }),
      ]).addTo(this.mapa);
    }
  }

  // ---------- recorrido GPS ----------
  async alternarGps() {
    this.gpsOn.set(!this.gpsOn());
    if (this.gpsOn() && !this.gpsDias().length) await this.cargarGps(this.gpsDia());
  }

  async cargarGps(dia: string): Promise<void> {
    const perfil = this.perfilSel();
    if (perfil === 'todos') { this.gpsPuntos.set([]); return; }
    this.gpsCargando.set(true);
    try {
      const r = await fetch(`/api/puntos?perfil=${encodeURIComponent(perfil)}&dia=${encodeURIComponent(dia)}`, { cache: 'no-store' });
      if (!r.ok) throw new Error();
      const j = (await r.json()) as { dias: { dia: string; n: number }[]; puntos: PuntoGps[] };
      this.gpsDias.set(j.dias);
      if (!dia && j.dias.length) { this.gpsDia.set(j.dias[0].dia); return this.cargarGps(j.dias[0].dia); }
      this.gpsDia.set(dia);
      this.gpsPuntos.set(j.puntos);
    } catch {
      this.mostrarAviso('No se pudo cargar el recorrido GPS.');
    } finally {
      this.gpsCargando.set(false);
    }
  }

  elegirDiaGps(dia: string) { this.cargarGps(dia); }

  gpsKm = computed(() => {
    const p = this.gpsPuntos();
    let km = 0;
    for (let i = 1; i < p.length; i++) km += distKm(p[i - 1], p[i]);
    return km;
  });

  private pintarRuta(pts: { lat: number; lon: number }[]) {
    this.gRuta?.setMap(null); this.gRuta = undefined;
    this.lRuta?.remove(); this.lRuta = undefined;
    if (!pts.length || !this.mapaListo()) return;
    if (this.g) {
      this.gRuta = new google.maps.Polyline({ map: this.g, path: pts.map((p) => ({ lat: p.lat, lng: p.lon })), strokeColor: '#2563eb', strokeWeight: 4, strokeOpacity: 0.85 });
      const b = new google.maps.LatLngBounds();
      pts.forEach((p) => b.extend({ lat: p.lat, lng: p.lon }));
      this.g.fitBounds(b, 60);
    } else if (this.mapa) {
      this.lRuta = L.polyline(pts.map((p) => [p.lat, p.lon] as Pt), { color: '#2563eb', weight: 4, opacity: 0.85 }).addTo(this.mapa);
      this.mapa.fitBounds(this.lRuta.getBounds(), { padding: [60, 60] });
    }
  }

  /** Carga perfiles y viajes desde la API. Si no hay sesión, muestra el PIN. */
  async cargar() {
    try {
      const r = await fetch('/api/viajes', { cache: 'no-store' });
      if (r.status === 401) { this.sesion.set('login'); return; }
      if (!r.ok) throw new Error();
      const j: { perfiles: Perfil[]; viajes: Viaje[]; porUbicar: number } = await r.json();
      this.perfiles.set(j.perfiles);
      this.todos.set(j.viajes);
      if (this.perfilSel() === 'todos' && j.perfiles.length) this.perfilSel.set(j.perfiles[0].id);
      this.sesion.set('ok');
      if (j.porUbicar > 0) this.ubicarPendientes(j.porUbicar);
    } catch {
      this.sesion.set('error');
    }
  }

  cambioPin(el: HTMLInputElement) {
    el.value = el.value.replace(/\D/g, '');
    this.pinTxt.set(el.value);
    this.pinError.set('');
    if (el.value.length === 6) this.entrar(el.value);
  }

  /** Busca en segundo plano las sugerencias de ubicación que falten, por tandas, y va refrescando el mapa. */
  private async ubicarPendientes(inicial: number) {
    if (this.ubicando() !== null) return;
    this.ubicando.set(inicial);
    try {
      for (let ronda = 0; ronda < 60; ronda++) {
        const r = await fetch('/api/ubicar', { method: 'POST' });
        if (!r.ok) break;
        const { ubicados, pendientes } = (await r.json()) as { ubicados: number; pendientes: number };
        this.ubicando.set(pendientes);
        const rv = await fetch('/api/viajes', { cache: 'no-store' });
        if (rv.ok) {
          const j: { perfiles: Perfil[]; viajes: Viaje[] } = await rv.json();
          this.perfiles.set(j.perfiles);
          this.todos.set(j.viajes);
        }
        if (pendientes === 0 || ubicados === 0) break;
      }
    } catch { /* sin red: se reintenta al abrir la app */ }
    this.ubicando.set(null);
  }

  async entrar(pin: string) {
    this.pinError.set('');
    if (!/^\d{6}$/.test(pin)) return;
    this.pinEnviando.set(true);
    try {
      const r = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin }) });
      if (r.ok) { await this.cargar(); return; }
      this.pinError.set((await r.json().catch(() => ({}))).error ?? 'No se pudo entrar.');
    } catch {
      this.pinError.set('Sin conexión con el servidor.');
    } finally {
      this.pinEnviando.set(false);
    }
  }

  async salir() {
    await fetch('/api/login', { method: 'DELETE' });
    this.todos.set([]);
    this.cancelar();
    this.sesion.set('login');
  }

  // ---------- navegación ----------
  elegirPerfil(id: string) {
    if (id === this.perfilSel()) return;
    if (this.sucio()) { this.mostrarAviso('Tienes cambios sin guardar. Guarda la ruta o deshaz los cambios antes de cambiar de perfil.'); return; }
    this.cancelar();
    this.perfilSel.set(id);
    if (id === 'todos') this.vista.set('calor');
    else if (this.vista() === 'marcar') this.irA('marcar');
  }

  irA(v: 'calor' | 'marcar') {
    if (v === 'marcar' && this.esTodos()) { this.mostrarAviso('Elige un perfil para marcar sus rutas.'); return; }
    this.vista.set(v);
    setTimeout(() => this.mapa?.invalidateSize());
    if (v === 'marcar' && !this.editId()) {
      const primero = this.ordenados().find((x) => !this.confirmada(x));
      if (primero) this.empezar(primero);
    }
  }

  // ---------- marcado de rutas ----------
  confirmada(v: Viaje | null) { return !!v && !!v.manualO && !!v.manualD; }

  empezar(v: Viaje) {
    if (this.sucio() && this.editId() !== v.id) {
      this.mostrarAviso('Tienes cambios sin guardar. Guarda la ruta o cancela antes de cambiar.');
      return;
    }
    this.error.set('');
    this.editId.set(v.id);
    this.cargarBorrador(v);
    this.activo.set(v.manualO ? 'd' : 'o');
    this.encuadrar(this.borrador());
  }

  private cargarBorrador(v: Viaje) {
    this.borrador.set({
      o: v.oLat !== null ? [v.oLat, v.oLon!] : null,
      d: v.dLat !== null ? [v.dLat, v.dLon!] : null,
      oMan: !!v.manualO,
      dMan: !!v.manualD,
    });
    this.sucio.set(false);
  }

  private encuadrar(b: Borrador | null) {
    if (!b) return;
    const pts = [b.o, b.d].filter(Boolean) as Pt[];
    if (this.g) {
      if (pts.length === 2) {
        const bb = new google.maps.LatLngBounds();
        pts.forEach((p) => bb.extend({ lat: p[0], lng: p[1] }));
        this.g.fitBounds(bb, 140);
      } else if (pts.length === 1) { this.g.panTo({ lat: pts[0][0], lng: pts[0][1] }); this.g.setZoom(Math.max(this.g.getZoom() ?? 13, 15)); }
      return;
    }
    if (!this.mapa) return;
    if (pts.length === 2) this.mapa.fitBounds(L.latLngBounds(pts), { padding: [140, 140], maxZoom: 16 });
    else if (pts.length === 1) this.mapa.setView(pts[0], Math.max(this.mapa.getZoom(), 15));
  }

  private poner(k: Extremo, p: Pt) {
    const b = this.borrador();
    if (!b) return;
    this.borrador.set({ ...b, [k]: p, [k + 'Man']: true });
    this.sucio.set(true);
  }

  private clicMapa(lat: number, lng: number) {
    if (this.vista() !== 'marcar' || !this.borrador()) return;
    const k = this.activo();
    this.poner(k, [+lat.toFixed(6), +lng.toFixed(6)]);
    if (k === 'o') this.activo.set('d');
  }

  cancelar() {
    this.editId.set(null);
    this.borrador.set(null);
    this.sucio.set(false);
    this.error.set('');
  }

  restaurar() {
    const v = this.editando();
    if (v) { this.cargarBorrador(v); this.error.set(''); }
  }

  async guardar() {
    const v = this.editando(), b = this.borrador();
    if (!v || !b?.o || !b.d || !this.puedeGuardar()) return;
    this.guardando.set(true);
    this.error.set('');
    try {
      const r = await fetch('/api/ubicacion', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ perfil: v.perfil, id: v.id, o: b.o, d: b.d }), // los dos puntos en una sola transacción
      });
      if (r.status === 401) { this.sesion.set('login'); return; }
      const j = await r.json();
      if (!r.ok || !j.viaje) throw new Error();
      this.todos.update((vs) => vs.map((x) => (x.perfil === v.perfil && x.id === v.id ? { ...j.viaje, perfil: v.perfil } : x)));
      this.sucio.set(false);
      this.mostrarAviso('Ruta guardada');
      this.siguiente(v.id);
    } catch {
      this.error.set('No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.');
    } finally {
      this.guardando.set(false);
    }
  }

  /** Siguiente ruta pendiente, a partir de la actual y dando la vuelta. */
  siguiente(desde: string | null = this.editId()) {
    const todos = this.ordenados();
    const i = todos.findIndex((x) => x.id === desde);
    const orden = [...todos.slice(i + 1), ...todos.slice(0, Math.max(i, 0))];
    const sig = orden.find((x) => x.id !== desde && !this.confirmada(x));
    this.sucio.set(false);
    if (sig) this.empezar(sig);
    else { this.cancelar(); this.mostrarAviso('Todas las rutas están confirmadas'); }
  }

  estado(k: Extremo): string {
    const b = this.borrador();
    if (!b || !b[k]) return 'Toca el mapa para colocarlo';
    return b[(k + 'Man') as 'oMan' | 'dMan'] ? 'Colocado' : 'Sugerido: ajústalo o confírmalo';
  }

  corto(dir: string) { return dir.replace(/, (Cuenca, )?Azuay, (Ecuador|Équateur)$/, ''); }

  @HostListener('document:keydown', ['$event'])
  teclas(e: KeyboardEvent) {
    if (this.vista() !== 'marcar' || !this.editId()) return;
    const t = e.target as HTMLElement;
    if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') return;
    if (e.key === 'Enter' && !(t.tagName === 'BUTTON') && this.puedeGuardar()) { e.preventDefault(); this.guardar(); }
    if (e.key === 'Escape') this.cancelar();
  }

  private mostrarAviso(t: string) {
    this.aviso.set(t);
    clearTimeout(this.avisoTimer);
    this.avisoTimer = setTimeout(() => this.aviso.set(''), 2600);
  }

  // ---------- pintado del mapa ----------
  private dibujar(viajes: Viaje[], punto: 'origen' | 'destino', peso: 'viajes' | 'ganancia', vista: string) {
    if (!this.mapa && !this.g) return;
    this.capa?.remove();
    this.capa = undefined;
    this.gOverlay?.setProps({ layers: [] });
    if (vista !== 'calor') return;
    const pts = viajes
      .map((v) => (punto === 'origen' ? [v.oLat, v.oLon] : [v.dLat, v.dLon]).concat(peso === 'viajes' ? 1 : v.ganancia) as (number | null)[])
      .filter((p) => p[0] !== null && p[1] !== null) as [number, number, number][];
    if (!pts.length) return;
    const max = Math.max(...pts.map((p) => p[2]));
    if (this.g) {
      this.gOverlay?.setProps({
        layers: [new HeatmapLayer<[number, number, number]>({
          id: 'calor',
          data: pts,
          getPosition: (p) => [p[1], p[0]], // deck.gl usa [lon, lat]
          getWeight: (p) => p[2] / max,
          radiusPixels: 110,
          debounceTimeout: 300,
          intensity: 1,
          threshold: 0.02,
          colorRange: [[255, 214, 102, 0], [255, 196, 60, 60], [255, 150, 40, 110], [244, 100, 40, 150], [220, 50, 40, 180], [180, 20, 50, 205]], // transparente en el borde, como el mapa de Uber
          aggregation: 'SUM',
        })],
      });
      return;
    }
    this.capa = new (HeatLayer as any)(
      pts.map((p) => [p[0], p[1], p[2] / max] as [number, number, number]),
      { radius: 30, blur: 22, minOpacity: 0.45, maxZoom: 16, gradient: GRADIENTE },
    ).addTo(this.mapa);
  }

  private pintarMarcadores(b: Borrador | null, activo: Extremo) {
    if (!this.mapa && !this.g) return;
    this.marcadores.clearLayers();
    this.gMarcas.forEach((m) => (m.map = null));
    this.gMarcas = [];
    if (this.g) this.g.setOptions({ draggableCursor: b ? 'crosshair' : undefined });
    else this.mapa.getContainer().classList.toggle('marcando', !!b);
    if (!b) return;
    const pinG = (k: Extremo, p: Pt | null, man: boolean) => {
      if (!p) return;
      const el = document.createElement('div');
      el.className = `pin ${k === 'o' ? 'redondo' : 'cuadrado'} ${man ? 'fijo' : 'sugerido'} ${activo === k ? 'activo' : ''}`;
      el.textContent = k === 'o' ? 'A' : 'B';
      const m = new google.maps.marker.AdvancedMarkerElement({ map: this.g!, position: { lat: p[0], lng: p[1] }, content: el, gmpDraggable: true });
      m.addListener('dragend', () => {
        const q = m.position as google.maps.LatLng | google.maps.LatLngLiteral | null;
        if (!q) return;
        const lat = typeof q.lat === 'function' ? q.lat() : q.lat, lng = typeof q.lng === 'function' ? q.lng() : q.lng;
        this.poner(k, [+lat.toFixed(6), +lng.toFixed(6)]);
      });
      m.addListener('click', () => this.activo.set(k));
      this.gMarcas.push(m);
    };
    if (this.g) { pinG('o', b.o, b.oMan); pinG('d', b.d, b.dMan); return; }
    const pin = (k: Extremo, p: Pt | null, man: boolean) => {
      if (!p) return;
      const forma = k === 'o' ? 'redondo' : 'cuadrado';
      const m = L.marker(p, {
        draggable: true,
        icon: L.divIcon({
          className: '',
          html: `<div class="pin ${forma} ${man ? 'fijo' : 'sugerido'} ${activo === k ? 'activo' : ''}">${k === 'o' ? 'A' : 'B'}</div>`,
          iconSize: [36, 36],
          iconAnchor: [18, 18],
        }),
      }).addTo(this.marcadores);
      m.on('dragend', () => { const q = m.getLatLng(); this.poner(k, [+q.lat.toFixed(6), +q.lng.toFixed(6)]); });
      m.on('click', () => this.activo.set(k));
    };
    pin('o', b.o, b.oMan);
    pin('d', b.d, b.dMan);
  }

  private agrupar(size: number, clave: (f: Date) => number) {
    const g = Array.from({ length: size }, () => ({ n: 0, gan: 0, km: 0, h: 0 }));
    for (const v of this.viajes()) {
      const a = g[clave(this.fecha(v)!)];
      a.n++; a.gan += v.ganancia; a.km += v.km; a.h += v.duracionMin / 60;
    }
    return g.map((a) => ({ ...a, porKm: a.km ? a.gan / a.km : 0, porHora: a.h ? a.gan / a.h : 0 }));
  }

  fecha(v: Viaje) { return v.fecha ? new Date(v.fecha) : null; }
  dow(f: Date) { return (f.getDay() + 6) % 7; } // 0 = lunes
  fechaCorta(v: Viaje) {
    const f = this.fecha(v);
    return f ? `${DIAS[this.dow(f)]} ${f.getDate()}/${f.getMonth() + 1} · ${String(f.getHours()).padStart(2, '0')}:${String(f.getMinutes()).padStart(2, '0')}` : 'Sin fecha';
  }

  toggleDia(i: number) { this.diaSel.set(this.diaSel() === i ? null : i); }
  toggleHora(i: number) { this.horaSel.set(this.horaSel() === i ? null : i); }
  limpiar() { this.diaSel.set(null); this.horaSel.set(null); }
}

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

const distKm = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};
