import { validateRequest } from '../../middleware/validateRequest.js';
import { createContentRouter } from '../../utils/content.js';
import { slugParamSchema } from '../../utils/validators.js';
import { PageController } from './page.controller.js';
import { PageValidation } from './page.validation.js';

// Custom pages such as Privacy Policy and Terms and Conditions, written in the admin panel
export const PageRouter = createContentRouter(PageController, PageValidation);

PageRouter.get('/:slug', validateRequest({ params: slugParamSchema }), PageController.getBySlug);
