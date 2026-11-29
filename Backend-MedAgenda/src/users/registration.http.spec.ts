import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { DatabaseService } from '../db/database.service';
import * as helpers from '../auth/repo/helpers';
import { DATA_POLICY_HASH, DATA_POLICY_SNAPSHOT, DATA_POLICY_VERSION, getDataPolicy, hashDataPolicySnapshot } from './data-policy';

describe('Registration policy and validation HTTP contract', () => {
  let app: INestApplication;
  let service: UsersService;
  const db: any = { query: jest.fn(), execute: jest.fn(), inTx: jest.fn() };
  const payload = () => ({
    first_name: 'María', second_name: '', first_last_name: 'Pérez', second_last_name: 'Niño',
    legal_id: 'qa12345', user_phone_number: '+573000000000',
    user_email_address: 'consent@example.test', password: 'valid-password',
    data_consent: true, data_policy_version: DATA_POLICY_VERSION, data_policy_hash: DATA_POLICY_HASH,
  });

  beforeAll(async () => {
    const module = await Test.createTestingModule({ controllers: [UsersController], providers: [UsersService, { provide: DatabaseService, useValue: db }] }).compile();
    app = module.createNestApplication({ logger: false });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    service = app.get(UsersService);
    jest.spyOn(helpers, 'hashPassword').mockResolvedValue('server-password-hash');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    db.query.mockResolvedValue([]);
    db.execute.mockImplementation(async (sql: string) => ({ insertId: sql.includes('INSERT INTO users') ? 99 : 1, affectedRows: 1 }));
    db.inTx.mockImplementation(async fn => fn(db));
  });

  afterAll(async () => { jest.restoreAllMocks(); await app.close(); });

  it('publishes the exact canonical policy publicly without cache or user data', async () => {
    const response = await request(app.getHttpServer()).get('/users/data-policy').expect(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual(getDataPolicy());
    expect(response.body.responsible.contact_emails).toEqual(['miguel.suarezo@autonoma.edu.co', 'samuelf.sanchezv@autonoma.edu.co']);
    const { hash, ...snapshot } = response.body;
    expect(hashDataPolicySnapshot(snapshot)).toBe(hash);
    expect(db.query).not.toHaveBeenCalled();
  });

  it('returns policy copies and hashes the snapshot independently of JSON object key order', () => {
    const policy = getDataPolicy();
    policy.sections[0].body = 'altered client copy';
    expect(getDataPolicy().sections[0].body).not.toBe(policy.sections[0].body);
    const { hash, ...snapshot } = getDataPolicy();
    const reordered = Object.fromEntries(Object.entries(snapshot).reverse());
    expect(hashDataPolicySnapshot(reordered as any)).toBe(hash);
    expect(JSON.parse(DATA_POLICY_SNAPSHOT)).toEqual(snapshot);
  });

  it.each([undefined, false, 'true', 'false', 1, null])('rejects non-explicit consent %p before any account write', async consent => {
    await request(app.getHttpServer()).post('/users/register').send({ ...payload(), data_consent: consent }).expect(400);
    expect(db.inTx).not.toHaveBeenCalled();
    expect(helpers.hashPassword).not.toHaveBeenCalled();
  });

  it.each(['data_policy_version', 'data_policy_hash'])('rejects missing %s before side effects', async field => {
    const body: any = payload(); delete body[field];
    await request(app.getHttpServer()).post('/users/register').send(body).expect(400);
    expect(db.inTx).not.toHaveBeenCalled();
  });

  it.each([
    { data_policy_version: '2026-11-28.1' },
    { data_policy_hash: 'a'.repeat(64) },
  ])('returns DATA_POLICY_CHANGED for a stale accepted document %p', async override => {
    const response = await request(app.getHttpServer()).post('/users/register').send({ ...payload(), ...override }).expect(400);
    expect(response.body.code).toBe('DATA_POLICY_CHANGED');
    expect(db.inTx).not.toHaveBeenCalled();
    expect(helpers.hashPassword).not.toHaveBeenCalled();
  });

  it.each(['', '3001234567', '+570000000000', 'call +573000000000', '+573000000000 ext12'])('rejects invalid/non-international phone %p', async phone => {
    await request(app.getHttpServer()).post('/users/register').send({ ...payload(), user_phone_number: phone }).expect(400);
    expect(db.execute).not.toHaveBeenCalled();
  });

  it.each([undefined, '', '   '])('rejects missing or empty second surname %p', async surname => {
    await request(app.getHttpServer()).post('/users/register').send({ ...payload(), second_last_name: surname }).expect(400);
    expect(db.execute).not.toHaveBeenCalled();
  });

  it('normalizes international formatting and stores user and exact server-controlled consent in one transaction', async () => {
    await request(app.getHttpServer()).post('/users/register').send({ ...payload(),
      first_name: ' María ', second_last_name: ' Niño ', user_phone_number: ' +57 (300) 000-0000 ', user_email_address: ' CONSENT@EXAMPLE.TEST ',
    }).expect(201);
    expect(db.inTx).toHaveBeenCalledTimes(1);
    expect(db.execute).toHaveBeenCalledTimes(2);
    const [userSql, userArgs] = db.execute.mock.calls[0];
    expect(userSql).toContain('INSERT INTO users');
    expect(userArgs.slice(0, 8)).toEqual(['María', '', 'Pérez', 'Niño', 'qa12345', '+573000000000', 'consent@example.test', 'server-password-hash']);
    const [consentSql, consentArgs] = db.execute.mock.calls[1];
    expect(consentSql).toContain('UTC_TIMESTAMP(3)');
    expect(consentArgs).toEqual([99, DATA_POLICY_VERSION, DATA_POLICY_HASH, DATA_POLICY_SNAPSHOT]);
    expect(userSql).not.toContain('data_consent');
  });

  it('rejects forged timestamps and acceptance snapshots supplied by the client', async () => {
    await request(app.getHttpServer()).post('/users/register').send({ ...payload(), accepted_at: '2000-01-01', policy_snapshot: {} }).expect(400);
    expect(db.execute).not.toHaveBeenCalled();
  });

  it('maps existing emails and concurrent unique-key conflicts to409', async () => {
    db.query.mockResolvedValueOnce([{ existing: 1 }]);
    await request(app.getHttpServer()).post('/users/register').send(payload()).expect(409);
    expect(db.execute).not.toHaveBeenCalled();
    db.execute.mockRejectedValueOnce({ code: 'ER_DUP_ENTRY' });
    await request(app.getHttpServer()).post('/users/register').send(payload()).expect(409);
  });

  it('propagates a consent persistence failure through the transaction instead of reporting success', async () => {
    const failure = new Error('synthetic consent failure');
    db.execute.mockImplementation(async (sql: string) => {
      if (sql.includes('user_data_consents')) throw failure;
      return { insertId: 99 };
    });
    await expect(service.createUser(payload() as any)).rejects.toBe(failure);
    expect(db.inTx).toHaveBeenCalledTimes(1);
  });

  it('also enforces consent, current policy, required phone and surname on direct service calls', async () => {
    for (const overrides of [{ data_consent: false }, { data_policy_hash: 'a'.repeat(64) }, { user_phone_number: '+570000000000' }, { second_last_name: ' ' }]) {
      await expect(service.createUser({ ...payload(), ...overrides } as any)).rejects.toMatchObject({ status: 400 });
    }
    expect(db.execute).not.toHaveBeenCalled();
  });
});
