import { DecimalPipe } from '@angular/common';
import { AfterViewInit, Component, HostListener, computed, effect, signal } from '@angular/core';
import * as L from 'leaflet';
import { HeatLayer } from 'leaflet.heat';

type Pt = [number, number];
type Extremo = 'o' | 'd';

export interface Perfil { id: string; nombre: string }

export interface Viaje {
  id: string;
  perfil?: string;
  servicio?: string | null;
  fecha: string | null;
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
  soloManual = signal(false);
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

  private marcadores = L.layerGroup();
  private mapa!: L.Map;
  private capa?: L.Layer;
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
  conFecha = computed(() => this.viajes().filter((v) => v.fecha));
  porDia = computed(() => this.agrupar(7, (f) => this.dow(f)));
  porHora = computed(() => this.agrupar(24, (f) => f.getHours()));
  maxDia = computed(() => Math.max(1, ...this.porDia().map((d) => d.n)));
  maxHora = computed(() => Math.max(1, ...this.porHora().map((d) => d.n)));
  sinFecha = computed(() => this.viajes().length - this.conFecha().length);

  constructor() {
    effect(() => this.dibujar(this.filtrados(), this.punto(), this.peso(), this.soloManual(), this.vista()));
    effect(() => this.pintarMarcadores(this.vista() === 'marcar' ? this.borrador() : null, this.activo()));
  }

  async ngAfterViewInit() {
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
    this.mapa.on('click', (e: L.LeafletMouseEvent) => this.clicMapa(e.latlng));
    await this.cargar();
  }

  /** Carga perfiles y viajes desde la API. Si no hay sesión, muestra el PIN. */
  async cargar() {
    try {
      const r = await fetch('/api/viajes', { cache: 'no-store' });
      if (r.status === 401) { this.sesion.set('login'); return; }
      if (!r.ok) throw new Error();
      const j: { perfiles: Perfil[]; viajes: Viaje[] } = await r.json();
      this.perfiles.set(j.perfiles);
      this.todos.set(j.viajes);
      if (this.perfilSel() === 'todos' && j.perfiles.length) this.perfilSel.set(j.perfiles[0].id);
      this.sesion.set('ok');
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
    if (!b || !this.mapa) return;
    const pts = [b.o, b.d].filter(Boolean) as Pt[];
    if (pts.length === 2) this.mapa.fitBounds(L.latLngBounds(pts), { padding: [140, 140], maxZoom: 16 });
    else if (pts.length === 1) this.mapa.setView(pts[0], Math.max(this.mapa.getZoom(), 15));
  }

  private poner(k: Extremo, p: Pt) {
    const b = this.borrador();
    if (!b) return;
    this.borrador.set({ ...b, [k]: p, [k + 'Man']: true });
    this.sucio.set(true);
  }

  private clicMapa(ll: L.LatLng) {
    if (this.vista() !== 'marcar' || !this.borrador()) return;
    const k = this.activo();
    this.poner(k, [+ll.lat.toFixed(6), +ll.lng.toFixed(6)]);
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
  private dibujar(viajes: Viaje[], punto: 'origen' | 'destino', peso: 'viajes' | 'ganancia', soloManual: boolean, vista: string) {
    if (!this.mapa) return;
    this.capa?.remove();
    this.capa = undefined;
    if (vista !== 'calor') return;
    const pts = viajes
      .filter((v) => !soloManual || (punto === 'origen' ? v.manualO : v.manualD))
      .map((v) => (punto === 'origen' ? [v.oLat, v.oLon] : [v.dLat, v.dLon]).concat(peso === 'viajes' ? 1 : v.ganancia) as (number | null)[])
      .filter((p) => p[0] !== null && p[1] !== null) as [number, number, number][];
    if (!pts.length) return;
    const max = Math.max(...pts.map((p) => p[2]));
    this.capa = new (HeatLayer as any)(
      pts.map((p) => [p[0], p[1], p[2] / max] as [number, number, number]),
      { radius: 30, blur: 22, minOpacity: 0.45, maxZoom: 16, gradient: GRADIENTE },
    ).addTo(this.mapa);
  }

  private pintarMarcadores(b: Borrador | null, activo: Extremo) {
    if (!this.mapa) return;
    this.marcadores.clearLayers();
    this.mapa.getContainer().classList.toggle('marcando', !!b);
    if (!b) return;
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
    for (const v of this.conFecha()) {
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
