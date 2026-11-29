import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';
import { Professional, PRO_STATUSES } from '../professionals/professional.model.js';
import { VerificationDocument } from '../professionals/document.model.js';
import { AuditLog } from './auditLog.model.js';
import { VideoVerification } from '../videoVerification/videoVerification.model.js';
import { notify } from '../notifications/notify.js';
import { User } from '../users/user.model.js';
import { Booking } from '../bookings/booking.model.js';
import { Quotation } from '../quotations/quotation.model.js';
import { ServiceCategory } from '../categories/category.model.js';

const RULES = {
  approve: { to: 'approved', from: ['under_review', 'suspended'] },
  reject: { to: 'rejected', from: ['under_review'] },
  suspend: { to: 'suspended', from: ['approved', 'under_review'] },
};

export const listProfessionals = asyncHandler(async (req, res) => {
  const status = PRO_STATUSES.includes(req.query.status) ? req.query.status : 'under_review';
  const items = await Professional.find({ status }).populate('userId', 'name email phone').sort({ updatedAt: 1 }).limit(50);
  res.json({ success: true, data: { items } });
});

export const getProfessional = asyncHandler(async (req, res) => {
  const profile = await Professional.findById(req.params.id).select('+livePhotoData').populate('userId', 'name email phone status');
  if (!profile) throw new ApiError(404, 'Professional not found');
  const documents = await VerificationDocument.find({ professionalId: profile._id });
  res.set('Cache-Control', 'private, no-store');
  res.json({ success: true, data: { profile, documents } });
});

export const addProfessional = asyncHandler(async (req, res) => {
  const data = req.body;
  const uniqueCategories = [...new Set(data.categories)];
  if (uniqueCategories.length !== data.categories.length || (await ServiceCategory.countDocuments({ slug: { $in: uniqueCategories }, isActive: true })) !== uniqueCategories.length) {
    throw new ApiError(400, 'Choose valid active service categories');
  }
  if (await User.exists({ $or: [{ email: data.email.toLowerCase() }, { phone: data.phone }] })) throw new ApiError(409, 'An account with this email or phone already exists');

  const user = await User.create({ name: data.name, email: data.email.toLowerCase(), phone: data.phone, city: data.city, password: data.tempPassword, role: 'professional' });
  let profile;
  try {
    profile = await Professional.create({
      userId: user._id, city: data.city, categories: uniqueCategories, skills: data.skills, experienceYears: data.experienceYears,
      status: 'pending', addedByAdmin: true, addedBy: req.user._id,
      availability: 'available',
      ...(data.lat !== undefined && { location: { type: 'Point', coordinates: [data.lng, data.lat] } }),
    });
    await AuditLog.create({ adminId: req.user._id, action: 'professional_added', targetType: 'Professional', targetId: profile._id, reason: 'Added by admin; pending verification' });
    return res.status(201).json({ success: true, data: { profile: await profile.populate('userId', 'name email phone') } });
  } catch (error) {
    if (profile) await Professional.deleteOne({ _id: profile._id });
    await User.deleteOne({ _id: user._id });
    throw error;
  }
});

export const reviewAadhaar = asyncHandler(async (req, res) => {
  const { decision, note } = req.body;
  const p = await Professional.findById(req.params.id);
  if (!p) throw new ApiError(404, 'Professional not found');
  if (p.aadhaarStatus !== 'pending') throw new ApiError(409, 'There is no pending Aadhaar check to review');
  if (!p.aadhaarLast4 || !p.aadhaarChecksumValid || !p.livePhotoCapturedAt) throw new ApiError(409, 'A valid Aadhaar check and live photo are required');
  p.aadhaarStatus = decision === 'approve' ? 'approved' : 'rejected';
  p.aadhaarReviewNote = note;
  await p.save();
  await AuditLog.create({ adminId: req.user._id, action: `aadhaar_${decision}`, targetType: 'Professional', targetId: p._id, reason: note });
  await notify(p.userId, { type: 'verification', title: `Aadhaar check ${p.aadhaarStatus}`, body: note, link: '/professional' });
  res.json({ success: true, data: { aadhaarStatus: p.aadhaarStatus, note: p.aadhaarReviewNote } });
});

export const removeProfessional = asyncHandler(async (req, res) => {
  const { reason } = req.body;
  const p = await Professional.findById(req.params.id);
  if (!p) throw new ApiError(404, 'Professional not found');
  if (p.status === 'removed') throw new ApiError(409, 'This professional is already removed');
  if (await Booking.exists({ professionalId: p._id, status: { $in: ['CONFIRMED', 'IN_PROGRESS', 'COMPLETION_PENDING'] } })) {
    throw new ApiError(409, 'This professional has active bookings. Complete or cancel them before removal.');
  }
  const user = await User.findById(p.userId);
  if (!user) throw new ApiError(409, 'Professional account was not found');
  p.status = 'removed';
  p.removalReason = reason;
  p.reviewedBy = req.user._id;
  p.reviewedAt = new Date();
  user.status = 'removed';
  await Promise.all([p.save(), user.save()]);
  const rejected = await Quotation.updateMany({ professionalId: p._id, status: 'submitted' }, { $set: { status: 'rejected' } });
  await AuditLog.create({ adminId: req.user._id, action: 'professional_removed', targetType: 'Professional', targetId: p._id, reason });
  res.json({ success: true, data: { profile: p, rejectedQuotationCount: rejected.modifiedCount } });
});

export const decide = asyncHandler(async (req, res) => {
  const { decision, reason } = req.body;
  const rule = RULES[decision];
  const p = await Professional.findById(req.params.id).select('+aadhaarFingerprint');
  if (!p) throw new ApiError(404, 'Professional not found');
  if (!rule.from.includes(p.status)) throw new ApiError(409, `Cannot ${decision} a professional who is ${p.status}`);
  if (decision === 'approve') {
    if (!p.aadhaarFingerprint || p.aadhaarStatus !== 'approved' || !p.aadhaarChecksumValid) throw new ApiError(409, 'Approve the Aadhaar check before approving this professional');
    if (!p.livePhotoCapturedAt) throw new ApiError(409, 'A saved live photo is required before approval');
    if (!(await VideoVerification.exists({ professionalId: p._id, status: 'COMPLETED', result: 'PASSED' }))) throw new ApiError(409, 'Complete a passed live video verification before approving');
    p.rejectionReason = undefined;
    p.suspensionReason = undefined;
  } else if (decision === 'reject') {
    p.rejectionReason = reason;
  } else if (decision === 'suspend') {
    p.suspensionReason = reason;
  }
  p.status = rule.to;
  p.reviewedBy = req.user._id;
  p.reviewedAt = new Date();
  await p.save();
  await AuditLog.create({ adminId: req.user._id, action: decision, targetType: 'Professional', targetId: p._id, reason });
  await notify(p.userId, { type: 'verification', title: `Your profile was ${rule.to}`, body: reason || 'You can now receive customer requests.', link: '/professional' });
  res.json({ success: true, data: { profile: p } });
});
