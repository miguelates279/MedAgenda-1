# MedAgenda · Backend

API de MedAgenda para registro, clínicas, agenda médica, despacho de citas y recetas. Este directorio contiene el servidor de la aplicación móvil.

- Repositorio del servidor: https://github.com/miguelates279/MedAgenda-1, carpeta `Backend-MedAgenda`.
- Aplicación móvil: https://github.com/miguelates279/MedAgenda-Movil, rama `Main`.
- API de entrega: https://med-agenda-1-three.vercel.app
- Swagger: https://med-agenda-1-three.vercel.app/api/docs
- APK de entrega: https://drive.google.com/file/d/14yPtYtOg1QsSHOXsW7pGWazr2jY-9oAR/view

La URL base de las rutas es la raíz del servidor: `/users`, `/auth`, `/clinics`, etc. `/api/docs` corresponde a Swagger; no se debe añadir `/api` a todas las rutas.

## Tecnologías y estructura

Node.js y TypeScript con NestJS sobre Express, MySQL mediante `mysql2`, JWT/Passport, bcrypt y Swagger. El `package-lock.json` fija NestJS 11.1.8, TypeScript 5.9.3 y mysql2 3.15.3; usar `npm ci` para respetarlo. El entorno local de referencia utiliza Node 22.23.3 y npm 10.9.9. El comando de migraciones utiliza `process.loadEnvFile`, disponible en ese entorno.

[AppModule](src/app.module.ts) integra usuarios, autenticación, clínicas, médicos, ubicación, citas, administración y recetas. Los controladores reciben DTO validados y delegan en servicios. Los repositorios `repo/reads.ts` y `repo/writes.ts` realizan SQL explícito. Las reglas de agenda y transiciones se separan en [appointment-scheduling.ts](src/appointments/appointment-scheduling.ts) y [appointment-workflow.ts](src/appointments/appointment-workflow.ts).

[DatabaseService](src/db/database.service.ts) comparte un pool, entrega fechas SQL como texto y ofrece `inTx` con conexión única, commit, rollback y liberación de conexión. El registro con consentimiento y los cambios de agenda utilizan transacciones. No se utiliza un ORM ni se divide el backend en microservicios.

## Instalación y configuración local

Ejecutar desde `Backend-MedAgenda` con Node 22, npm y un servidor MySQL. El esquema necesita InnoDB, JSON y restricciones CHECK efectivamente aplicadas; las migraciones verifican tipos, índices y restricciones existentes. No se presupone compatibilidad con MariaDB.

```sh
npm ci
cp .env.example .env
```

En PowerShell también se puede copiar con `Copy-Item .env.example .env`. Reemplazar los valores `REPLACE_WITH_...` antes de arrancar. Mantener `.env`, contraseñas, certificados y claves de respaldo fuera del control de versiones.

| Variable | Uso |
| --- | --- |
| `PORT` | Puerto local; el valor por defecto es 3001. |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASS`, `DB_NAME` | Conexión MySQL. El SQL base usa el nombre fijo `MedAgenda`. |
| `DB_CONNECTION_LIMIT` | Límite del pool; por defecto 2. |
| `DB_SSL` | Activa TLS cuando vale `true`; un host de Aiven también lo activa. |
| `DB_SSL_CA` | Ruta local al certificado CA que lee el comando de migraciones cuando utiliza TLS. |
| `JWT_SECRET` | Secreto privado para firmar y verificar JWT. |
| `JWT_EXPIRY_TIME` | Configuración requerida de `JwtModule`; usar `7d` en el ejemplo. |
| `MIGRATION_BACKUP_KEY` | 32 bytes aleatorios representados por 64 caracteres hexadecimales para cifrar el respaldo de migración. Sustituir el marcador del ejemplo y conservar la clave separada del respaldo. |
| `WORKFLOW_INTEGRATION` | Las pruebas E2E con MySQL se habilitan solo con `1`; el ejemplo las deja desactivadas. |
| `VERCEL` | Variable gestionada por la plataforma. Dejarla vacía en local; si tiene valor se utiliza el handler serverless y no se abre el puerto local. |

El login actual fija una duración de 7 días en [AuthService.signToken](src/auth/auth.service.ts), aunque `JwtModule` lea `JWT_EXPIRY_TIME`. Cambiar únicamente esa variable no cambia la duración que fija ese método.

El pool de ejecución activa TLS con `rejectUnauthorized:false`; actualmente no valida el certificado del servidor. El CLI de migraciones sí usa `rejectUnauthorized:true` y `verifyIdentity:true`, con CA opcional mediante `DB_SSL_CA`. Configurar esa ruta no modifica la validación TLS del pool de ejecución.

## Crear un esquema local nuevo

La instalación de dependencias y el arranque de Nest no crean tablas ni datos DEMO. `db:migrate` amplía un esquema base existente: no sustituye a `MedAgenda.sql`.

1. Usar una instancia local dedicada sin una base previa llamada `MedAgenda`. Revisar el destino y `SHOW DATABASES LIKE 'MedAgenda';`: debe devolver cero filas. Si ya existe, no importar encima. El script base contiene `CREATE DATABASE MedAgenda` y `USE MedAgenda` y no está pensado para repetirse sobre una instalación existente.
2. Desde el cliente MySQL, conectado a esa instancia y con permisos para crear la base, ejecutar:

```sql
SET SESSION default_storage_engine = 'InnoDB';
SOURCE MedAgenda.sql;
```

3. Configurar `.env` para esa base, incluyendo una `MIGRATION_BACKUP_KEY` propia válida. El usuario que ejecuta las migraciones necesita acceso a las tablas y permisos para las operaciones DDL correspondientes. Ejecutar las tres migraciones mediante el runner. Ejemplo de ruta privada fuera del repositorio en PowerShell:

```powershell
$backupDirectory = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'MedAgenda/backups'
npm run db:migrate -- --backup-dir "$backupDirectory"
```

En otro sistema, pasar una ruta privada equivalente a `--backup-dir`. [scripts/migrate.cjs](scripts/migrate.cjs) carga automáticamente el `.env` situado en este directorio. Antes de migraciones pendientes crea un respaldo cifrado AES256-GCM, toma un lock de MySQL, verifica checksums y registra cada versión en `schema_migrations`. Exige tablas InnoDB y rechaza bases con vistas, triggers o rutinas que ese respaldo no cubre. Los cambios DDL no forman una transacción global ni tienen restauración automática.

El orden es:

| Archivo | Resultado principal |
| --- | --- |
| `20261126_001_appointment_workflow.cjs` | Estados, versiones, eventos e índices de las citas. |
| `20261126_002_clinic_administration.cjs` | Duración por cita y especialidades del médico dentro de cada clínica. |
| `20261129_003_registration_consent.cjs` | Constancias de consentimiento; no inventa aceptaciones para usuarios previos. |

4. Solo en esta instalación nueva y con los catálogos vacíos, cargar una vez los catálogos de ubicación y especialidades. Utilizan IDs de ejemplo y no son seeds idempotentes:

```sql
SOURCE LocationExampleRegs.sql;
SOURCE SpecialtyExampleRegs.sql;
```

5. Comprobar las tres versiones y las 16 tablas resultantes: 12 del esquema base, 3 añadidas por las migraciones y `schema_migrations`.

```sql
USE MedAgenda;
SELECT version FROM schema_migrations ORDER BY version;
SELECT COUNT(*) AS base_tables FROM information_schema.TABLES
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE';
```

No ejecutar `migration_add_user_fields.sql` después del esquema actual: los campos de perfil ya están en `MedAgenda.sql`. `clear_all_tables.sql`, `populate_database.sql` y `ClinicsAndMembers.sql` no forman parte de este procedimiento. Los SQL históricos de demostración no recrean las cuentas y citas de entrega. Para datos nuevos, registrar usuarios y crear la clínica/equipo mediante la app o los contratos de Swagger.

En una base existente, omitir el SQL base y los catálogos de ejemplo. Preparar su respaldo, revisar compatibilidad y aplicar solo las migraciones pendientes mediante el runner; una segunda ejecución sin pendientes no vuelve a aplicarlas.

## Ejecutar y comprobar

```sh
npm run start:dev
```

Servidor local: `http://localhost:3001`, salvo otro `PORT`. Swagger local: `http://localhost:3001/api/docs`. El endpoint público `GET /users/data-policy` permite comprobar el contrato de política. Para ejecutar la compilación:

```sh
npm run build
npm run start:prod
```

`build` ejecuta Nest y `tsc-alias`; `start:prod` ejecuta `dist/main`. El handler de [main.ts](src/main.ts) permite el despliegue en Vercel, con las variables y acceso MySQL configurados en la plataforma. Este README no despliega ni crea recursos remotos.

## Acceso y funcionalidades

El catálogo, los filtros y la política tienen rutas públicas. `POST /auth/login` entrega un JWT; las operaciones protegidas usan `Authorization: Bearer <token>`. El registro requiere consentimiento literal `true` y la versión/hash actuales de `GET /users/data-policy`; cuenta y constancia se guardan juntas. El teléfono se normaliza a E.164 y se conservan ambos apellidos obligatorios.

Los permisos se comprueban por clínica: Owner se obtiene de `clinics.clinic_owner`; Admin, Doctor y Employee se almacenan en `clinic_members`. El paciente accede a sus propios datos y citas. El propietario crea/administra su clínica; Owner/Admin gestionan los recursos permitidos y el equipo, y solo Owner puede eliminar una clínica sin registros clínicos que lo impidan. La recepción corresponde a Employee.

La agenda usa hora de Colombia y exige al menos 60 minutos para agendar, cancelar o reprogramar. Valida jornada, descanso, duración, disponibilidad, cierre y fines de semana. Los estados son `scheduled`, `confirmed`, `waiting`, `called`, `in_progress`, `completed`, `cancelled` y `no_show`, con acciones autorizadas, versiones y eventos; no son cambios libres de un campo.

Las recetas conservan paciente, médico autor, clínica, texto y fecha. Su contrato de documento entrega JSON autorizado al paciente titular o autor; el cliente genera el PDF. Los avisos 24 h/1 h son notificaciones locales de la app móvil: el backend proporciona las citas, no es un servicio de push remoto.

## Pruebas y límites de reproducción

```sh
npm test -- --runInBand
```

Las pruebas unitarias usan Jest. `npm run lint` aplica correcciones con `--fix`; no es un comando de consulta. `npm run test:e2e -- --runInBand` mantiene desactivadas las integraciones SQL mientras `WORKFLOW_INTEGRATION` no sea `1`; pruebas omitidas no equivalen a pruebas aprobadas.

Las E2E SQL necesitan un fixture descartable con nombre `medagenda_workflow_qa_...`. Algunas además exigen host 127.0.0.1, puerto 3317 y un datadir específico bajo `MedAgenda-Movil/dist/workflow/mysql-local/data`, así como datos base con IDs esperados. Esa preparación no está automatizada en los archivos versionados de este backend; no basta copiar `.env.example` para ejecutar las E2E. No deben dirigirse a la base de entrega ni a datos de usuarios.

El esquema recién creado queda sin usuarios, clínicas, citas ni recetas. Las credenciales de demostración se entregan por el canal académico correspondiente y no se incluyen aquí. La configuración y las migraciones no habilitan operaciones clínicas sin conexión ni convierten el historial textual en un expediente médico integral o en una certificación legal.
