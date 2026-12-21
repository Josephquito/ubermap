// Servidor MCP mínimo (JSON-RPC sobre HTTP, sin estado) para cargar viajes desde el chat de Claude.
import { completarUbicaciones, importarTexto, resumenPerfiles, slug } from './viajes';

const VERSIONES = ['2025-06-18', '2025-03-26', '2024-11-05'];

const HERRAMIENTAS = [
  {
    name: 'cargar_viajes',
    description:
      'Guarda en la base de datos los viajes de Uber de un perfil (por ejemplo "Joseph" o "Eri"). ' +
      'Pasa en `texto` el contenido EXACTO que el usuario copió desde la app de Uber (o el de su archivo .txt), sin resumirlo ni reformatearlo: ' +
      'el servidor lo interpreta. Cada viaje debe traer su línea de fecha, como "UberGo • 10 dic 2026 • 13:30", antes de "Duración". ' +
      'Es seguro repetir viajes ya cargados: se detectan y no se duplican. Si el perfil no existe, se crea.',
    inputSchema: {
      type: 'object',
      properties: {
        perfil: { type: 'string', description: 'Nombre del perfil dueño de los viajes, p. ej. "Joseph" o "Eri".' },
        texto: { type: 'string', description: 'Texto de los viajes tal como lo copió el usuario desde Uber.' },
      },
      required: ['perfil', 'texto'],
    },
  },
  {
    name: 'completar_ubicaciones',
    description:
      'Intenta ubicar en el mapa los viajes que quedaron sin sugerencia automática. Úsalo si cargar_viajes reportó `pendientesDeUbicar` mayor que 0; ' +
      'puede llamarse varias veces hasta que baje a 0. Las direcciones que Uber recorta no se pueden ubicar y se marcan a mano en la web.',
    inputSchema: { type: 'object', properties: { perfil: { type: 'string', description: 'Opcional: limitar a un perfil.' } } },
  },
  {
    name: 'resumen',
    description: 'Resumen por perfil: viajes cargados, rutas confirmadas y pendientes, ganancia total, $/km y $/hora, y el rango de fechas.',
    inputSchema: { type: 'object', properties: {} },
  },
];

type Rpc = { jsonrpc: '2.0'; id?: number | string | null; method: string; params?: any };

async function llamar(nombre: string, args: any) {
  switch (nombre) {
    case 'cargar_viajes': {
      if (typeof args?.perfil !== 'string' || typeof args?.texto !== 'string') throw new Error('Faltan `perfil` y `texto`.');
      const r = await importarTexto(args.perfil, args.texto, 40000);
      const aviso = r.omitidos.length ? ` Se omitieron ${r.omitidos.length} viaje(s) incompletos.` : '';
      const sinF = r.sinFecha ? ` ${r.sinFecha} viaje(s) vinieron sin fecha y no contarán en día/hora.` : '';
      return `Perfil ${r.perfil}${r.perfilCreado ? ' (creado)' : ''}: ${r.nuevos} viajes nuevos guardados, ${r.duplicados} ya existían.${aviso}${sinF}\n\n${JSON.stringify(r, null, 2)}`;
    }
    case 'completar_ubicaciones': {
      const perfil = typeof args?.perfil === 'string' && args.perfil ? slug(args.perfil) : undefined;
      return JSON.stringify(await completarUbicaciones(perfil, 40000), null, 2);
    }
    case 'resumen':
      return JSON.stringify(await resumenPerfiles(), null, 2);
    default:
      throw new Error(`Herramienta desconocida: ${nombre}`);
  }
}

/** Devuelve la respuesta JSON-RPC, o null si era una notificación. */
export async function manejar(msg: Rpc) {
  const ok = (result: unknown) => ({ jsonrpc: '2.0' as const, id: msg.id ?? null, result });
  const fallo = (code: number, message: string) => ({ jsonrpc: '2.0' as const, id: msg.id ?? null, error: { code, message } });
  if (msg.id === undefined) return null;
  switch (msg.method) {
    case 'initialize': {
      const pedida = msg.params?.protocolVersion;
      return ok({
        protocolVersion: VERSIONES.includes(pedida) ? pedida : VERSIONES[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'viajes-uber', version: '1.0.0' },
        instructions: 'Carga viajes de Uber a la base de datos del mapa de calor. Usa cargar_viajes con el texto tal cual lo copió el usuario.',
      });
    }
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: HERRAMIENTAS });
    case 'tools/call':
      try {
        return ok({ content: [{ type: 'text', text: await llamar(msg.params?.name, msg.params?.arguments) }] });
      } catch (e) {
        console.error(e);
        return ok({ isError: true, content: [{ type: 'text', text: `Error: ${e instanceof Error ? e.message : String(e)}` }] });
      }
    default:
      return fallo(-32601, `Método no soportado: ${msg.method}`);
  }
}
