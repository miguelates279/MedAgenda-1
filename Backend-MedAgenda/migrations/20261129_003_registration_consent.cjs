async function up(connection) {
  const [userColumns] = await connection.query('SHOW COLUMNS FROM users');
  const userId = userColumns.find(column => column.Field === 'user_id');
  const phone = userColumns.find(column => column.Field === 'user_phone_number');
  if (!userId || !['int', 'int unsigned'].includes(userId.Type) || userId.Null !== 'NO') throw new Error('Unexpected users.user_id definition');
  const phoneCapacity = Number(/^varchar\((\d+)\)$/.exec(phone?.Type ?? '')?.[1]);
  if (!phone || phoneCapacity < 16 || phone.Null !== 'NO') throw new Error('users.user_phone_number must preserve a required phone with capacity for E.164');
  await connection.query(`CREATE TABLE IF NOT EXISTS user_data_consents (
    consent_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id ${userId.Type} NOT NULL,
    accepted BOOLEAN NOT NULL,
    policy_version VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    policy_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    policy_snapshot JSON NOT NULL,
    accepted_at DATETIME(3) NOT NULL,
    PRIMARY KEY (consent_id),
    UNIQUE KEY uq_user_data_consent_version (user_id,policy_version),
    CONSTRAINT fk_user_data_consent_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT chk_user_data_consent_accepted CHECK (accepted = 1),
    CONSTRAINT chk_user_data_consent_snapshot CHECK (
      JSON_TYPE(policy_snapshot) = 'OBJECT' AND
      JSON_CONTAINS_PATH(policy_snapshot,'one','$.version') = 1 AND
      JSON_TYPE(JSON_EXTRACT(policy_snapshot,'$.version')) = 'STRING' AND
      JSON_UNQUOTE(JSON_EXTRACT(policy_snapshot,'$.version')) = policy_version
    )
  ) ENGINE=InnoDB`);
  const [columns] = await connection.query('SHOW COLUMNS FROM user_data_consents');
  const expected = {
    consent_id: 'bigint unsigned', user_id: userId.Type, accepted: 'tinyint(1)',
    policy_version: 'varchar(32)', policy_hash: 'char(64)', policy_snapshot: 'json', accepted_at: 'datetime(3)',
  };
  if (columns.length !== Object.keys(expected).length || Object.entries(expected).some(([name, type]) => {
    const column = columns.find(value => value.Field === name);
    return !column || column.Type !== type || column.Null !== 'NO' || column.Default !== null;
  })) throw new Error('Unexpected user_data_consents columns');
  const [indexes] = await connection.query('SHOW INDEX FROM user_data_consents');
  for (const [name, fields] of [['PRIMARY', ['consent_id']], ['uq_user_data_consent_version', ['user_id', 'policy_version']]]) {
    const found = indexes.filter(row => row.Key_name === name).sort((a, b) => a.Seq_in_index - b.Seq_in_index);
    if (found.map(row => row.Column_name).join(',') !== fields.join(',') || found.some(row => Number(row.Non_unique) !== 0)) throw new Error(`Unexpected consent index ${name}`);
  }
  const [foreignKeys] = await connection.query(`SELECT k.COLUMN_NAME,k.REFERENCED_TABLE_NAME,k.REFERENCED_COLUMN_NAME,r.UPDATE_RULE,r.DELETE_RULE
    FROM information_schema.KEY_COLUMN_USAGE k JOIN information_schema.REFERENTIAL_CONSTRAINTS r
      ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME AND r.TABLE_NAME=k.TABLE_NAME
    WHERE k.TABLE_SCHEMA=DATABASE() AND k.TABLE_NAME='user_data_consents' AND k.CONSTRAINT_NAME='fk_user_data_consent_user'`);
  if (foreignKeys.length !== 1 || foreignKeys[0].COLUMN_NAME !== 'user_id' || foreignKeys[0].REFERENCED_TABLE_NAME !== 'users' || foreignKeys[0].REFERENCED_COLUMN_NAME !== 'user_id' || foreignKeys[0].UPDATE_RULE !== 'CASCADE' || foreignKeys[0].DELETE_RULE !== 'CASCADE') throw new Error('Unexpected consent user foreign key');
  const [checks] = await connection.query(`SELECT tc.CONSTRAINT_NAME,cc.CHECK_CLAUSE,tc.ENFORCED
    FROM information_schema.CHECK_CONSTRAINTS cc JOIN information_schema.TABLE_CONSTRAINTS tc
      ON tc.CONSTRAINT_SCHEMA=cc.CONSTRAINT_SCHEMA AND tc.CONSTRAINT_NAME=cc.CONSTRAINT_NAME
    WHERE tc.CONSTRAINT_SCHEMA=DATABASE() AND tc.TABLE_NAME='user_data_consents'`);
  const normalize = clause => clause.replace(/\\/g, '').replace(/_[a-z0-9]+(?=')/gi, '').replace(/[`\s()]/g, '').toLowerCase();
  const expectedChecks = {
    chk_user_data_consent_accepted: 'accepted=1',
    chk_user_data_consent_snapshot: "json_typepolicy_snapshot='object'andjson_contains_pathpolicy_snapshot,'one','$.version'=1andjson_typejson_extractpolicy_snapshot,'$.version'='string'andjson_unquotejson_extractpolicy_snapshot,'$.version'=policy_version",
  };
  for (const [name, clause] of Object.entries(expectedChecks)) {
    const found = checks.filter(value => value.CONSTRAINT_NAME === name);
    if (found.length !== 1 || found[0].ENFORCED !== 'YES' || normalize(found[0].CHECK_CLAUSE) !== clause) throw new Error(`Unexpected or unenforced consent constraint ${name}`);
  }
}

module.exports = { up };
