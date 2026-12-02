export function readBootSecrets(env: NodeJS.ProcessEnv) {
  const credentialKey = env.BOOPAY_CREDENTIAL_KEY?.trim() ?? '';
  const adminToken = env.BOOPAY_ADMIN_TOKEN?.trim() ?? '';
  if (!/^[0-9a-f]{64}$/i.test(credentialKey)) throw new Error('missing_credential_key');
  if (adminToken.length < 32) throw new Error('missing_admin_token');
  return { credentialKey, adminToken };
}
