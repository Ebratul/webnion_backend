import { IntegrationService } from '../module/integration/integration.service.js';

// Emails go through the server set under Email & Storage in the admin panel, or the SMTP_* keys until it is saved.
// Without either, nothing is sent and the caller carries on.
export const isMailConfigured = async () => (await IntegrationService.mailServer()) !== null;

export const sendMail = async (mail: { to: string; subject: string; html: string; replyTo?: string }) => {
  const server = await IntegrationService.mailServer();
  if (!server) return false;
  await IntegrationService.transport(server).sendMail({ from: server.from, ...mail });
  return true;
};
