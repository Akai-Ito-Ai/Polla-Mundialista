# La Polla Mundialera

Portal estático para jugar una polla familiar del Mundial: autenticación, fixture por fases, predicciones por usuario, resultados reales y tabla de posiciones calculada automáticamente.

## Qué incluye

- Autenticación con Supabase Auth.
- Predicciones por partido, bloqueadas al inicio del encuentro.
- Panel de administrador para crear partidos, cargar resultados y asignar roles.
- Reglas de seguridad RLS para que cada usuario solo edite sus predicciones abiertas.
- Cálculo de puntos en la base de datos:
  - 5 puntos por marcador exacto.
  - 3 puntos por acertar ganador o empate.
  - 1 punto por acertar diferencia de gol si no acertaste el resultado.
- Despliegue como sitio estático, sin servidor propio.

## Configuración de Supabase

1. Crea un proyecto en [Supabase](https://supabase.com).
2. En **SQL Editor**, ejecuta el contenido de `supabase/schema.sql`.
3. En **Authentication > URL Configuration**, agrega:
   - `http://localhost:5173` para pruebas locales.
   - La URL pública donde despliegues la app.
4. En **Project Settings > API**, copia:
   - Project URL.
   - `anon public` key.
5. Pega esos valores en `config.js`.

El `supabaseUrl` debe ser la URL base del proyecto, por ejemplo `https://abc123.supabase.co`. No uses la URL del dashboard ni la URL REST que termina en `/rest/v1/`.

La `anon public` key está diseñada para vivir en el navegador. La seguridad real queda en las políticas RLS de `supabase/schema.sql`.

## Primer administrador

1. Abre la app y crea tu cuenta.
2. En Supabase, ejecuta:

```sql
select id, display_name, role from public.profiles;
```

3. Luego promueve tu usuario:

```sql
update public.profiles
set role = 'admin'
where id = 'PEGA_AQUI_TU_ID';
```

Al recargar la app verás la pestaña **Admin**.

## Ejecutar localmente

Desde esta carpeta:

```bash
python3 -m http.server 5173
```

Abre `http://localhost:5173`.

## Datos de prueba

Después de ejecutar el esquema, puedes cargar partidos ficticios con:

```sql
-- En Supabase SQL Editor
-- Ejecuta el contenido de supabase/sample-data.sql
```

También puedes crear todo el fixture desde la pestaña **Admin**.

## Despliegue

Puedes publicar estos archivos como sitio estático en Vercel, Netlify, Cloudflare Pages o GitHub Pages.

Para Vercel o Netlify:

- Build command: vacío.
- Output directory: `.`.
- Asegúrate de que `config.js` tenga los valores reales antes de desplegar.

Para GitHub Pages:

- Sube el repositorio con `index.html`, `app.js`, `styles.css`, `config.js` y la carpeta `supabase`.
- Activa Pages desde la rama principal.
- Agrega la URL de Pages en Supabase Auth.
