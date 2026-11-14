import { catchAsync } from '../../utils/catchAsync.js';
import { sendResponse } from '../../utils/sendResponse.js';
import { InquiryService } from './inquiry.service.js';

const create = catchAsync(async (req, res) => {
  await InquiryService.create(req.body);
  sendResponse(res, 201, 'Inquiry received');
});

const list = catchAsync(async (_req, res) => {
  sendResponse(res, 200, 'Inquiries retrieved', await InquiryService.list());
});

const update = catchAsync(async (req, res) => {
  sendResponse(res, 200, 'Inquiry updated', await InquiryService.update(req.params.id as string, req.body));
});

const remove = catchAsync(async (req, res) => {
  await InquiryService.remove(req.params.id as string);
  sendResponse(res, 200, 'Inquiry deleted');
});

const blockSender = catchAsync(async (req, res) => {
  sendResponse(res, 200, 'Sender blocked', await InquiryService.blockSender(req.params.id as string));
});

const spamFilter = catchAsync(async (_req, res) => {
  sendResponse(res, 200, 'Spam filter retrieved', await InquiryService.spamFilter());
});

const saveSpamFilter = catchAsync(async (req, res) => {
  sendResponse(res, 200, 'Spam filter saved', await InquiryService.saveSpamFilter(req.body));
});

export const InquiryController = { create, list, update, remove, blockSender, spamFilter, saveSpamFilter };
