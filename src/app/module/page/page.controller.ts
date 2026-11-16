import { catchAsync } from '../../utils/catchAsync.js';
import { createContentController } from '../../utils/content.js';
import { getLocale } from '../../utils/localize.js';
import { sendResponse } from '../../utils/sendResponse.js';
import { PageService } from './page.service.js';

export const PageController = {
  ...createContentController(PageService, 'Pages'),
  getBySlug: catchAsync(async (req, res) => {
    sendResponse(res, 200, 'Page retrieved', await PageService.getPublicBySlug(req.params.slug as string, getLocale(req)));
  }),
};
