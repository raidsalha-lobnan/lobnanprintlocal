/**
 * Email-based consent is a real action only when the central Google OAuth
 * backend and email-delivery service are both ready. A disabled form is not
 * a useful backup control and should not be shown before that point.
 */
export const canOfferDriveEmailConsent = (
  drive: { backend?: string | null } | null,
  oauth: { connected?: boolean; oauthReady?: boolean; mailReady?: boolean } | null
): boolean => (
  drive?.backend === 'google-oauth' &&
  oauth?.connected === false &&
  oauth.oauthReady === true &&
  oauth.mailReady === true
);
