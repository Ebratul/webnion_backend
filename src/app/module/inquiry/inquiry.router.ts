import { Router } from 'express';
import { auth } from '../../middleware/auth.js';
import { inquiryLimiter } from '../../middleware/rateLimiter.js';
import { validateRequest } from '../../middleware/validateRequest.js';
import { idParamSchema } from '../../utils/validators.js';
import { InquiryController } from './inquiry.controller.js';
import { InquiryValidation } from './inquiry.validation.js';

export const InquiryRouter = Router();

InquiryRouter.post('/', inquiryLimiter, validateRequest({ body: InquiryValidation.create }), InquiryController.create);
InquiryRouter.get('/', auth(), InquiryController.list);
// The spam rules and the last blocked messages. Before '/:id' so the path is not read as an id.
InquiryRouter.get('/spam-filter', auth(), InquiryController.spamFilter);
InquiryRouter.put('/spam-filter', auth(), validateRequest({ body: InquiryValidation.spamFilter }), InquiryController.saveSpamFilter);
InquiryRouter.post('/:id/block', auth(), validateRequest({ params: idParamSchema }), InquiryController.blockSender);
InquiryRouter.delete('/:id', auth(), validateRequest({ params: idParamSchema }), InquiryController.remove);
InquiryRouter.patch(
  '/:id',
  auth(),
  validateRequest({ params: idParamSchema, body: InquiryValidation.update }),
  InquiryController.update,
);
