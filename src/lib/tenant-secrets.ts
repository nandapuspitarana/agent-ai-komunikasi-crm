/**
 * Mail credentials stored in Tenant.visitorConfig.emailConfig. Only users who may manage the tenant's
 * settings (see ROLES_MANAGE in api-guard) get them; everyone else gets the config without these fields.
 */
const SECRET_FIELDS: Record<string, string[]> = {
  azure: ['clientSecret'],
  gmail: ['appPassword'],
  custom: ['pass'],
};

/** Returns a copy of `tenant` whose visitorConfig.emailConfig has every secret field removed. Input is not mutated. */
export function redactTenantSecrets<T extends { visitorConfig?: unknown }>(tenant: T): T {
  const vc = tenant.visitorConfig;
  if (!vc || typeof vc !== 'object' || Array.isArray(vc)) return tenant;
  const emailConfig = (vc as Record<string, unknown>).emailConfig;
  if (!emailConfig || typeof emailConfig !== 'object') return tenant;

  const redacted: Record<string, unknown> = { ...(emailConfig as Record<string, unknown>) };
  for (const [provider, fields] of Object.entries(SECRET_FIELDS)) {
    const block = redacted[provider];
    if (!block || typeof block !== 'object') continue;
    const copy: Record<string, unknown> = { ...(block as Record<string, unknown>) };
    for (const f of fields) delete copy[f];
    redacted[provider] = copy;
  }
  return { ...tenant, visitorConfig: { ...(vc as Record<string, unknown>), emailConfig: redacted } };
}
