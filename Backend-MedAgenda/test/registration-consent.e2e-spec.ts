import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/db/database.service';
import { DATA_POLICY_HASH, DATA_POLICY_VERSION, getDataPolicy, hashDataPolicySnapshot } from '../src/users/data-policy';

const enabled = process.env.WORKFLOW_INTEGRATION === '1';
const databaseName = process.env.DB_NAME ?? '';
if (enabled && !/^medagenda_workflow_qa_[a-zA-Z0-9_]+$/i.test(databaseName)) throw new Error('Registration tests require an isolated workflow database.');
const integration = enabled ? describe : describe.skip;

integration('Registration consent HTTP and MySQL integration', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let verified = false;
  let serial = 0;
  const payload = (overrides: Record<string, unknown> = {}) => ({
    first_name: 'María', second_name: null, first_last_name: 'Pérez', second_last_name: 'Niño',
    legal_id: `qac${String(++serial).padStart(8, '0')}`,
    user_phone_number: '+573000000000', user_email_address: `qa-consent-${serial}@example.test`, password: 'layout123',
    data_consent: true, data_policy_version: DATA_POLICY_VERSION, data_policy_hash: DATA_POLICY_HASH,
    ...overrides,
  });
  const register = (body: object) => request(app.getHttpServer()).post('/users/register').send(body);
  const count = async () => (await db.query<{ total: number }>("SELECT COUNT(*) AS total FROM users WHERE user_email_address LIKE 'qa-consent-%@example.test' AND legal_id LIKE 'qac%'")).at(0)!.total;
  const cleanup = async () => {
    if (!verified) throw new Error('Isolated registration schema not verified.');
    await db.execute("DELETE FROM users WHERE user_email_address LIKE 'qa-consent-%@example.test' AND legal_id LIKE 'qac%'");
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init(); db = app.get(DatabaseService);
    const [identity] = await db.query<{ name: string; port: number; datadir: string }>('SELECT DATABASE() AS name,@@port AS port,@@datadir AS datadir');
    if (identity.name.toLowerCase() !== databaseName.toLowerCase() || !/^medagenda_workflow_qa_[a-zA-Z0-9_]+$/i.test(identity.name) || Number(identity.port) !== 3317 || process.env.DB_HOST !== '127.0.0.1' || !identity.datadir.replace(/\\/g, '/').toLowerCase().replace(/\/$/, '').endsWith('/medagenda-movil/dist/workflow/mysql-local/data')) throw new Error('Refusing registration writes outside the owned local schema.');
    verified = true;
  });
  beforeEach(cleanup);
  afterAll(async () => { if (verified) await cleanup(); if (app) await app.close(); });

  it('publishes the canonical policy anonymously and leaves legacy users without fabricated acceptance', async () => {
    const response = await request(app.getHttpServer()).get('/users/data-policy').expect(200);
    expect(response.body).toEqual(getDataPolicy());
    const [legacy] = await db.query<{ total: number }>('SELECT COUNT(*) AS total FROM user_data_consents WHERE user_id IN (101,102,201,202,301,302,401)');
    expect(Number(legacy.total)).toBe(0);
  });

  it('reruns the additive migration without changing existing users or fabricating acceptance', async () => {
    const migration = require('../migrations/20261129_003_registration_consent.cjs');
    const connection = await db.getConnection();
    try {
      const [before] = await connection.query('SELECT * FROM users ORDER BY user_id');
      await migration.up(connection);
      await migration.up(connection);
      const [after] = await connection.query('SELECT * FROM users ORDER BY user_id');
      expect(after).toEqual(before);
      const [receipts] = await db.query<{ total: number }>('SELECT COUNT(*) AS total FROM user_data_consents');
      expect(Number(receipts.total)).toBe(0);
    } finally { connection.release(); }
  });

  it('enforces true acceptance and an explicit matching snapshot version at the database boundary', async () => {
    const { hash, ...snapshot } = getDataPolicy();
    for (const [accepted, document] of [[0, snapshot], [1, {}], [1, { ...snapshot, version: 'wrong' }]] as const) {
      await expect(db.inTx(async tx => {
        await tx.execute('INSERT INTO user_data_consents(user_id,accepted,policy_version,policy_hash,policy_snapshot,accepted_at) VALUES(?,?,?,?,?,UTC_TIMESTAMP(3))', [101, accepted, DATA_POLICY_VERSION, hash, JSON.stringify(document)]);
      })).rejects.toMatchObject({ code: 'ER_CHECK_CONSTRAINT_VIOLATED' });
    }
    const [receipts] = await db.query<{ total: number }>('SELECT COUNT(*) AS total FROM user_data_consents');
    expect(Number(receipts.total)).toBe(0);
  });

  it('persists a canonical phone, password hash and exact accepted policy with server UTC time atomically', async () => {
    const body = payload({ user_phone_number: ' +57 (300) 000-0000 ', user_email_address: ' QA-CONSENT-FORMATTED@EXAMPLE.TEST ', legal_id: 'qacformatted' });
    const before = Date.now();
    await register(body).expect(201);
    const [user] = await db.query<{ user_id: number; user_phone_number: string; password_hash: string; user_email_address: string }>('SELECT user_id,user_phone_number,password_hash,user_email_address FROM users WHERE legal_id=?', [body.legal_id]);
    expect(user.user_phone_number).toBe('+573000000000');
    expect(user.user_email_address).toBe('qa-consent-formatted@example.test');
    expect(user.password_hash).not.toBe(body.password);
    const consents = await db.query<{ accepted: number; policy_version: string; policy_hash: string; policy_snapshot: string | object; accepted_at: string }>('SELECT accepted,policy_version,policy_hash,policy_snapshot,accepted_at FROM user_data_consents WHERE user_id=?', [user.user_id]);
    expect(consents).toHaveLength(1);
    const consent = consents[0];
    expect(Number(consent.accepted)).toBe(1);
    expect(consent.policy_version).toBe(DATA_POLICY_VERSION);
    expect(consent.policy_hash).toBe(DATA_POLICY_HASH);
    const snapshot = typeof consent.policy_snapshot === 'string' ? JSON.parse(consent.policy_snapshot) : consent.policy_snapshot;
    const { hash, ...expected } = getDataPolicy();
    expect(snapshot).toEqual(expected);
    expect(hashDataPolicySnapshot(snapshot as any)).toBe(hash);
    const accepted = Date.parse(consent.accepted_at.replace(' ', 'T') + 'Z');
    expect(accepted).toBeGreaterThanOrEqual(before - 1000);
    expect(accepted).toBeLessThanOrEqual(Date.now() + 1000);
    const login = await request(app.getHttpServer()).post('/auth/login').send({ email: user.user_email_address, password: body.password }).expect(201);
    expect(login.body.token).toEqual(expect.any(String));
    const profile = await request(app.getHttpServer()).get('/users/profile').auth(login.body.token, { type: 'bearer' }).expect(200);
    expect(profile.body.user_id).toBe(user.user_id);
    expect(profile.body).not.toHaveProperty('policy_snapshot');
    expect(profile.body).not.toHaveProperty('password_hash');
  });

  it.each([undefined, false, 'true', 1, null])('rejects consent %p without creating an account or receipt', async value => {
    const before = await count();
    await register(payload({ data_consent: value })).expect(400);
    expect(await count()).toBe(before);
  });

  it.each([
    { data_policy_version: '2026-11-28.1' },
    { data_policy_hash: 'f'.repeat(64) },
  ])('rejects a stale policy %p with a refreshable error and no rows', async override => {
    const response = await register(payload(override)).expect(400);
    expect(response.body.code).toBe('DATA_POLICY_CHANGED');
    expect(await count()).toBe(0);
  });

  it.each([
    { user_phone_number: '' }, { user_phone_number: '3001234567' },
    { user_phone_number: '+570000000000' }, { second_last_name: '' }, { second_last_name: '  ' },
  ])('enforces the same required registration fields %p', async override => {
    await register(payload(override)).expect(400);
    expect(await count()).toBe(0);
  });

  it('supports valid international numbers longer than the old13-character assumption', async () => {
    const body = payload({ user_phone_number: '+8801712345678' });
    await register(body).expect(201);
    const [row] = await db.query<{ user_phone_number: string }>('SELECT user_phone_number FROM users WHERE legal_id=?', [body.legal_id]);
    expect(row.user_phone_number).toBe('+8801712345678');
  });

  it('rejects client-controlled receipt fields without creating a user', async () => {
    await register(payload({ accepted_at: '2000-01-01', policy_snapshot: {} })).expect(400);
    expect(await count()).toBe(0);
  });

  it('rolls back the user if the consent table is unavailable', async () => {
    await db.execute('RENAME TABLE user_data_consents TO user_data_consents_qa_offline');
    try {
      await register(payload()).expect(500);
      expect(await count()).toBe(0);
    } finally {
      await db.execute('RENAME TABLE user_data_consents_qa_offline TO user_data_consents');
    }
    const [row] = await db.query<{ total: number }>('SELECT COUNT(*) AS total FROM user_data_consents');
    expect(Number(row.total)).toBe(0);
  });

  it('serializes duplicate-email races into one complete account and one conflict', async () => {
    const first = payload(); const second = payload({ user_email_address: first.user_email_address });
    const responses = await Promise.all([register(first), register(second)]);
    expect(responses.map(value => value.status).sort()).toEqual([201, 409]);
    expect(await count()).toBe(1);
    const [receipt] = await db.query<{ total: number }>('SELECT COUNT(*) AS total FROM user_data_consents');
    expect(Number(receipt.total)).toBe(1);
  });

  it('serializes duplicate-identification races without orphaned consent records', async () => {
    const first = payload(); const second = payload({ legal_id: first.legal_id });
    const responses = await Promise.all([register(first), register(second)]);
    expect(responses.map(value => value.status).sort()).toEqual([201, 409]);
    expect(await count()).toBe(1);
    const [receipt] = await db.query<{ total: number }>('SELECT COUNT(*) AS total FROM user_data_consents');
    expect(Number(receipt.total)).toBe(1);
  });

  it('keeps user/profile updates independent from the accepted historical policy', async () => {
    const body = payload(); await register(body).expect(201);
    const login = await request(app.getHttpServer()).post('/auth/login').send({ email: body.user_email_address, password: body.password }).expect(201);
    await request(app.getHttpServer()).put('/users/profile').auth(login.body.token, { type: 'bearer' }).send({ second_last_name: 'Gómez', user_phone_number: '+57 301 000 0000' }).expect(200);
    const [receipt] = await db.query<{ policy_hash: string; policy_snapshot: object }>('SELECT policy_hash,policy_snapshot FROM user_data_consents');
    expect(receipt.policy_hash).toBe(DATA_POLICY_HASH);
    expect(hashDataPolicySnapshot(receipt.policy_snapshot as any)).toBe(DATA_POLICY_HASH);
  });
});
