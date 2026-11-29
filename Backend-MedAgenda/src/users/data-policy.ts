import { createHash } from 'node:crypto';

export interface DataPolicyContent {
  version: string;
  published_at: string;
  title: string;
  responsible: { name: string; contact_emails: string[] };
  sections: { title: string; body: string }[];
}

export interface DataPolicyDocument extends DataPolicyContent {
  hash: string;
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

const content: DataPolicyContent = {
  version: '2026-11-29.1',
  published_at: '2026-11-29',
  title: 'Política de tratamiento de datos personales',
  responsible: {
    name: 'Equipo académico de MedAgenda: Miguel Suárez Obando y Samuel Felipe Sánchez Vargas',
    contact_emails: ['miguel.suarezo@autonoma.edu.co', 'samuelf.sanchezv@autonoma.edu.co'],
  },
  sections: [
    {
      title: 'Responsable y contacto',
      body: 'El equipo académico de MedAgenda, integrado por Miguel Suárez Obando y Samuel Felipe Sánchez Vargas, es responsable del tratamiento de los datos de la aplicación. Puedes presentar solicitudes de privacidad a miguel.suarezo@autonoma.edu.co o samuelf.sanchezv@autonoma.edu.co.',
    },
    {
      title: 'Datos que se registran',
      body: 'La cuenta incluye nombres, apellidos, identificación, teléfono, correo y una contraseña que se almacena mediante un hash. Al usar los servicios también se registran las citas, sus motivos y estados, y las fórmulas emitidas por el médico. Los datos adicionales del perfil se suministran de forma opcional.',
    },
    {
      title: 'Finalidades y acceso',
      body: 'Los datos permiten identificar y autenticar tu cuenta, gestionar citas, disponibilidad y atención médica, mostrar el historial autorizado, emitir recetas y programar recordatorios locales. El acceso depende del usuario y de sus permisos dentro de cada clínica; el catálogo público no incluye el historial de pacientes.',
    },
    {
      title: 'Datos de salud y autorización',
      body: 'Los motivos de consulta, las citas y las fórmulas pueden contener datos sensibles de salud. La autorización es voluntaria y comprende su tratamiento para las funciones descritas. Si no la aceptas, no se crea una cuenta; puedes seguir consultando el catálogo como invitado. La app no realiza diagnósticos automatizados ni sustituye el criterio médico.',
    },
    {
      title: 'Recordatorios y archivos compartidos',
      body: 'Los recordatorios se programan en este dispositivo y no incluyen síntomas ni notas clínicas. Puedes guardar o compartir una receta en PDF mediante las opciones del sistema. El archivo contiene datos personales y de salud: tú eliges la ubicación o el destinatario, y debes comprobarlo antes de confirmar el envío. Los servicios externos que elijas pueden aplicar sus propias políticas.',
    },
    {
      title: 'Tus derechos y solicitudes',
      body: 'Puedes solicitar conocer, actualizar o rectificar tus datos, una prueba de la autorización y la información sobre su uso. También puedes solicitar la revocación o supresión cuando corresponda; los registros sujetos a un deber de conservación deberán revisarse antes de su eliminación. Envía tu solicitud a cualquiera de los correos de contacto e indica cómo podemos verificar tu identidad, sin enviar tu contraseña. Puedes acudir a la Superintendencia de Industria y Comercio para presentar una queja.',
    },
    {
      title: 'Constancia y conservación',
      body: 'Al crear la cuenta se conserva una constancia de aceptación con la fecha del servidor, la versión y una copia exacta de esta política. Los datos existentes no se presentan como autorizaciones nuevas. La conservación y las solicitudes de eliminación se revisan según el tipo de registro y las obligaciones aplicables. Puedes consultar las condiciones correspondientes mediante los correos de contacto.',
    },
    {
      title: 'Marco de referencia',
      body: 'Esta política toma como referencia la Ley Estatutaria 1581 de 2012 sobre protección de datos personales en Colombia. La aceptación se refiere a la versión y al contenido que se muestran aquí; los cambios de contenido deben publicarse con una versión diferente.',
    },
  ],
};

export const DATA_POLICY_VERSION = content.version;
export const DATA_POLICY_SNAPSHOT = canonicalJson(content);
export const DATA_POLICY_HASH = createHash('sha256').update(DATA_POLICY_SNAPSHOT, 'utf8').digest('hex');

export function getDataPolicy(): DataPolicyDocument {
  return { ...JSON.parse(DATA_POLICY_SNAPSHOT), hash: DATA_POLICY_HASH };
}

export function hashDataPolicySnapshot(snapshot: DataPolicyContent): string {
  return createHash('sha256').update(canonicalJson(snapshot), 'utf8').digest('hex');
}
