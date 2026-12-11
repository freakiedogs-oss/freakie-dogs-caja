# Integración de lo que construyó Mauricio (Calidad) al ERP

> Revisión del «paquete de réplica» del 11-dic-2026 (commit A `1d14cf6`, B `aa024bc`) y propuesta para incorporarlo al ERP. Documento de trabajo: **no se ha tocado código, base de datos ni producción**.

## 1. Qué trae el paquete

Son **dos aplicaciones distintas**, cada una con su propio Supabase y su propio Vercel (cuentas personales de Mauricio):

| | **A · Biblioteca & Estudio** | **B · Excelencia Freakie Dogs** |
|---|---|---|
| Para qué | Capacitación DO-007 (vida útil y conservación de 41 materiales): biblioteca, estudio con 123 preguntas, juego de parejas, 200 retos con foto, ranking, analítica | Plataforma de gestión de calidad: Hub Documental (FSSC 22000 / ISO 22000), Calidad (inspecciones), Sistema de Gestión (estilo Planner), Cumplimiento regulatorio, Innovación (evaluaciones sensoriales), Comunicación y Cultura, Inducción |
| Tecnología | HTML + JS sin build (~4.4K líneas) | Next.js 16 + TypeScript + Server Actions (~41K líneas) |
| Base de datos | ~15 tablas, 737 escenarios, 200 retos | ~105 tablas, 67 migraciones, 12 buckets privados |
| Login | Supabase Auth (correo y contraseña) | Supabase Auth (correo y contraseña) |
| Roles | general · verificador · keymaster | keymaster · aprobador · qa · actualizador · colaborador (+ externos, p. ej. fumigadores) |
| Autorización | RLS con `auth.uid()` | RLS con `auth.uid()` («única capa real») |

Peso por módulo de B (líneas TS): Calidad 9.8K (+2.8K de lógica offline/sync/PDF) · Sistema de Gestión 7.7K · Comunicación y Cultura 5.4K · Cumplimiento 3.7K · Innovación 3.6K · Inducción 1.1K.

**Lo más valioso** es Calidad: 3 checklists (BPM 93 ítems, BPL 65, CIP 53) con matriz regulatoria, ramificación de hallazgos, nota ponderada calculada en la base por trigger, firmas, fotos, PDF, **modo offline con IndexedDB y sincronización idempotente**, ranking por sucursal y panel de Dirección.

**Calidad del trabajo:** alta. RLS bien pensada (GRANT explícitos, triggers para permisos por columna, cuarentena + sha256 en evidencias), bitácora de decisiones (`docs/decisions.md`, 3.6K líneas), auditorías propias, respaldos cifrados diarios. El paquete no trae secretos (solo la llave publicable de su Supabase, que es pública).

## 2. Choques con el ERP (verificado contra la base `btboxlwfqcbrdfrlnwln`)

1. **Login — el choque principal.** El ERP entra por **PIN** (`erp_login`, 172 usuarios en `usuarios_erp`, sin cuenta en `auth.users`) con la llave anon. Todo lo de Mauricio depende de `auth.uid()` en la RLS. Si se pasara tal cual a la forma de entrar del ERP, **su seguridad quedaría anulada** (el ERP no tiene un `auth.uid()` por persona).
2. **`public.sucursales` existe en las dos bases** con formas distintas: ERP = `uuid` + `store_code` (M001, S003…); B = `id text` tipo `'paseo-venecia'`, `'santa-tecla'`, `'pruebas'`. Es la única tabla que choca por nombre. Las demás (`profiles`, `documents`, `modules`, `areas`, `news`…) no existen en el ERP, pero sus nombres son muy genéricos y conviene aislarlas.
3. **Roles distintos.** Los 5 roles de B y los 3 de A no existen en `permisos_rol`/`usuarios_erp.rol`. Hay que mapearlos: un gerente del ERP debería ser «colaborador» o «inspector» en Calidad; QA/Mauricio = keymaster.
4. **Tecnología distinta.** Next.js con Server Actions (código de servidor, `sharp`, `@react-pdf/renderer`, conversión HEIC) contra React + Vite estático en el ERP. Portar no es copiar archivos: hay que reescribir.
5. **Funciones que ya se cruzan con el ERP:**
   - **BPM del chili:** ya está en el ERP (`BPMChiliView`/`BPMChiliClaro`, «versión Mauricio» del 23-sep). Su «Maestros de Calidad» (equipos, calibraciones, químicos) quedó pendiente y encaja con B.
   - **Incidentes Casa Matriz** (`incidentes_produccion`, categoría «calidad») ↔ hallazgos de Calidad.
   - **Innovación** (`ev_productos`, `ev_ingredientes`) ↔ catálogo y recetas del ERP: hoy son catálogos separados que se desincronizarán.
   - **Inducción / Capacitaciones / Biblioteca (A)** ↔ RRHH (empleados, Mi Desempeño).
   - **Sistema de Gestión** (tareas tipo Planner) ↔ «Mis Pendientes».
6. **Datos reales en su Supabase.** Ya hay inspecciones, firmas, fotos y documentos en producción. Hay que mudarlos (`pg_dump` del esquema + copia de Storage, guía de Mauricio §7), no empezar de cero.
7. **Lo que no viene:** cambios de Calidad sin commit, la migración `20261125000004`, las 200 postales de A (~20 MB) y la rama de auditoría v1.59 de A. Hay que pedírselos a Mauricio antes de cerrar su entorno.

## 3. Opciones

### Opción 1 — Misma base, cada app con su código (recomendada como primer paso)
- Las tablas de B pasan al Supabase del ERP en un **esquema propio `excelencia`** (y A en `capacitacion`). Así no chocan con `public` ni rozan el aislamiento multi-tenant del DTE.
- La app Next.js de Mauricio sigue igual y se apunta al Supabase del ERP (cambian 4 variables de entorno y el `search_path`/prefijo de esquema).
- `excelencia.profiles` gana `usuario_erp_id` (→ `usuarios_erp.id`) y `excelencia.sucursales` se vuelve una vista o mapeo hacia `public.sucursales.store_code`.
- El ERP **lee** los datos de Calidad para sus tableros (nota por sucursal junto a ventas, hallazgos críticos abiertos en «Mis Pendientes» del gerente, ranking en Dashboard Ejecutivo) y muestra un acceso directo a la app de Calidad.
- **Costo:** días, no meses. **Seguridad:** se conserva la RLS de Mauricio. **Contra:** dos apps y, al principio, dos formas de entrar.

### Opción 2 — Reescribir todo dentro del ERP (React/Vite)
- ~45K líneas a reescribir, la RLS por `auth.uid()` tendría que pasar a RPC con PIN (más débil) y se pierde el trabajo offline ya probado en el teléfono del inspector. Meses de trabajo y riesgo de romper Calidad en uso. **No recomendada.**

### Opción 3 — Híbrida (recomendada como destino)
Opción 1 + dos pasos:
1. **Un solo login:** una Edge Function que, al validar el PIN, entregue una sesión Supabase de verdad (usuario de `auth.users` ligado a `usuarios_erp`). Con eso las dos apps comparten sesión y la RLS de Mauricio sigue funcionando. Esto también le da al ERP lo que hoy no tiene: RLS por persona.
2. **Portar al ERP solo lo que usa el personal de sucursal** (correr una inspección, ver hallazgos de mi sucursal, Biblioteca/Estudio de A dentro de «Mi Desempeño»/RRHH). Lo de oficina (Hub Documental, Cumplimiento, Sistema de Gestión, editores de checklist) se queda en la app de Mauricio.

## 4. Plan propuesto (por fases, cada una verificable)

| Fase | Qué | Quién decide / revisa |
|---|---|---|
| 0 | Pedir a Mauricio: commit de lo pendiente, migración `…000004`, postales de A, dump de datos y Storage. Registrar en EN_PROGRESO de Notion. | Jose + Mauricio |
| 1 | Crear esquemas `excelencia` y `capacitacion` en el Supabase del ERP con las migraciones de Mauricio adaptadas (prefijo de esquema, `sucursales` → mapeo a `store_code`). Primero en una **rama de Supabase**, no en producción. | Jose/Cesar |
| 2 | Mudar datos y archivos de Storage; apuntar las dos apps al Supabase del ERP; verificar con dos cuentas (paso 12 de su guía). Dejar el entorno viejo vivo 1–2 semanas. | Mauricio + Jose |
| 3 | Mapeo de personas y roles: `profiles.usuario_erp_id`, regla de rol ERP → rol Calidad. | Jose + Mauricio |
| 4 | Lecturas desde el ERP: nota de Calidad y críticos abiertos por sucursal en dashboards; hallazgos del gerente en «Mis Pendientes»; ligar `incidentes_produccion` categoría calidad. | Cesar |
| 5 | Login único PIN → sesión Supabase (Edge Function). | Jose (toca login del ERP: probar POS antes) |
| 6 | Portar pantallas de sucursal (inspección, Biblioteca/Estudio) y unir catálogos (Innovación ↔ recetas; Maestros de Calidad ↔ BPM chili). | Por definir |

**No se toca:** DTE/DTEaaS, POS, cierre de caja ni KDS. Nada de esto requiere cambios ahí salvo la fase 5 (login), que se prueba aparte.

## 5. Decisiones que necesito

1. ¿Opción 1 → 3 (recomendada) o reescribir todo (opción 2)?
2. ¿Mauricio sigue desarrollando Calidad en su app Next.js, o el equipo del ERP la absorbe?
3. ¿Se mudan los datos reales de su Supabase (inspecciones, documentos, fotos) o se arranca limpio?
4. ¿Dónde vive la app de Calidad: el Vercel de Freakie Dogs (otro proyecto) o un subdominio del ERP?
5. ¿Entra también A (Biblioteca & Estudio) o por ahora solo B?
