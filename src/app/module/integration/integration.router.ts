import { Router } from 'express';
import { auth } from '../../middleware/auth.js';
import { integrationLimiter } from '../../middleware/rateLimiter.js';
import { validateRequest } from '../../middleware/validateRequest.js';
import { catchAsync } from '../../utils/catchAsync.js';
import { sendResponse } from '../../utils/sendResponse.js';
import { ActivityLogService, clientIp } from '../activity-log/activity-log.service.js';
import { IntegrationService } from './integration.service.js';
import { IntegrationValidation } from './integration.validation.js';

// Email & Storage in the admin panel. Admins only: these settings hold passwords.
export const IntegrationRouter = Router();

const admin = auth('ADMIN');
const actor = (req: Parameters<typeof clientIp>[0]) => ({ actorId: req.user!.id, actorName: req.user!.name, actorEmail: req.user!.email, ip: clientIp(req) });
// Saving and testing reach outside servers, so they are not left open to endless retries
const outsideCalls = integrationLimiter;

IntegrationRouter.get(
  '/',
  admin,
  catchAsync(async (_req, res) => {
    sendResponse(res, 200, 'Settings retrieved', await IntegrationService.get());
  }),
);

IntegrationRouter.put(
  '/mail',
  admin,
  outsideCalls,
  validateRequest({ body: IntegrationValidation.mailServer }),
  catchAsync(async (req, res) => {
    const mail = await IntegrationService.saveMail(req.body);
    await ActivityLogService.record({ ...actor(req), action: 'UPDATE', resource: 'integrations', summary: 'Updated the email server', details: `${mail.host}:${mail.port}${req.body.password ? ', new password' : ''}` });
    sendResponse(res, 200, 'Email server saved', await IntegrationService.get());
  }),
);

IntegrationRouter.delete(
  '/mail',
  admin,
  catchAsync(async (req, res) => {
    await IntegrationService.clearMail();
    await ActivityLogService.record({ ...actor(req), action: 'DELETE', resource: 'integrations', summary: 'Removed the email server settings' });
    sendResponse(res, 200, 'Email server removed', await IntegrationService.get());
  }),
);

IntegrationRouter.post(
  '/mail/test',
  admin,
  outsideCalls,
  validateRequest({ body: IntegrationValidation.testMail }),
  catchAsync(async (req, res) => {
    await IntegrationService.sendTestMail(req.body.to);
    sendResponse(res, 200, `Test email sent to ${req.body.to}`, null);
  }),
);

IntegrationRouter.put(
  '/media',
  admin,
  outsideCalls,
  validateRequest({ body: IntegrationValidation.mediaStorage }),
  catchAsync(async (req, res) => {
    const media = await IntegrationService.saveMedia(req.body);
    await ActivityLogService.record({ ...actor(req), action: 'UPDATE', resource: 'integrations', summary: 'Updated media storage', details: `Cloudinary ${media.cloudName}, folder ${media.folder}` });
    sendResponse(res, 200, 'Media storage saved', await IntegrationService.get());
  }),
);

IntegrationRouter.delete(
  '/media',
  admin,
  catchAsync(async (req, res) => {
    await IntegrationService.clearMedia();
    await ActivityLogService.record({ ...actor(req), action: 'DELETE', resource: 'integrations', summary: 'Removed the Cloudinary settings' });
    sendResponse(res, 200, 'Media storage removed', await IntegrationService.get());
  }),
);

IntegrationRouter.post(
  '/media/test',
  admin,
  outsideCalls,
  catchAsync(async (_req, res) => {
    await IntegrationService.testMedia();
    sendResponse(res, 200, 'Cloudinary answered', null);
  }),
);
