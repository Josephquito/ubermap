# Viajes Uber · mapa de calor de Cuenca

Angular (mapa, login y marcado de rutas) + funciones serverless en `api/` + Prisma + Neon.

## Desarrollo local
1. `cp .env.example .env` y completa los valores (la `DATABASE_URL` puede ser tu rama de Neon).
2. `npx prisma migrate deploy` crea las tablas.
3. `npm run sembrar` pasa a la base los datos locales de `perfiles/*` (solo la primera vez).
4. `npm start` levanta la API (puerto 3001) y Angular (puerto 4200).

## Desplegar en Vercel
1. Crea el proyecto en Neon y copia la cadena de conexión (la *pooled* para la app; la directa, sin pooler, como `DATABASE_URL_UNPOOLED` para migrar).
2. Sube el repo a GitHub (los datos personales y `.env` están en `.gitignore`) e impórtalo en Vercel.
3. En *Settings → Environment Variables* agrega: `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `APP_PIN` (6 dígitos), `SESSION_SECRET` (`openssl rand -hex 32`) y `MCP_TOKEN` (`openssl rand -hex 24`).
4. Cada deploy ejecuta `prisma migrate deploy` y compila Angular.
5. Una sola vez, desde tu máquina y con la `DATABASE_URL` de Neon en `.env`: `npm run sembrar`.

## Cargar viajes desde el chat de Claude (conector MCP)
En claude.ai: *Settings → Connectors → Add custom connector* y pega
`https://TU-DOMINIO.vercel.app/api/mcp/<MCP_TOKEN>`.
Luego, en un chat, pega el texto de los viajes (o adjunta el `.txt`) y di de qué perfil son.
Herramientas: `cargar_viajes`, `completar_ubicaciones`, `resumen`.
Repetir viajes ya cargados no los duplica. Cada viaje debe traer su línea de fecha y hora (`UberGo • 10 dic 2026 • 13:30`): sin ella no se registra.

## Seguridad
- El PIN se valida en el servidor; la sesión es una cookie firmada y `HttpOnly`. Tras 8 PIN fallidos desde una IP se bloquea 15 minutos.
- Un PIN de 6 dígitos es una barrera ligera, no una defensa fuerte: no pongas aquí nada más sensible que estas ganancias.
- La URL del conector lleva un token secreto: quien la tenga puede cargar viajes. No la compartas; si se filtra, cambia `MCP_TOKEN`.
