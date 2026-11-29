import { Router } from 'express';
import { z } from 'zod';
import { protect, authorize } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { listProfessionals, getProfessional, decide, addProfessional, removeProfessional, reviewAadhaar } from './admin.controller.js';

const addSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().regex(/^\d{10}$/, 'Enter a 10-digit mobile number'),
  city: z.string().trim().min(2).max(60),
  tempPassword: z.string().min(8).max(72).regex(/[A-Za-z]/, 'Include a letter').regex(/\d/, 'Include a number').refine((v) => Buffer.byteLength(v, 'utf8') <= 72, 'Password must be at most 72 bytes'),
  categories: z.array(z.string().trim().min(1)).min(1).max(5),
  skills: z.array(z.string().trim().min(1)).max(15).default([]),
  experienceYears: z.coerce.number().int().min(0).max(60).default(0),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
}).refine((v) => (v.lat === undefined) === (v.lng === undefined), { message: 'Enter both latitude and longitude, or leave both blank' });

const aadhaarReviewSchema = z.object({
  decision: z.enum(['approve', 'reject']),
  note: z.string().trim().min(3).max(300),
});

const removeSchema = z.object({
  reason: z.string().trim().min(3).max(300),
});

const decisionSchema = z
  .object({ decision: z.enum(['approve', 'reject', 'suspend']), reason: z.string().trim().max(300).optional() })
  .refine((d) => d.decision === 'approve' || (d.reason && d.reason.length >= 3), { message: 'A reason of at least 3 characters is required', path: ['reason'] });

const router = Router();
router.use(protect, authorize('admin'));
router.post('/professionals', validate(addSchema), addProfessional);
router.get('/professionals', listProfessionals);
router.get('/professionals/:id', getProfessional);
router.patch('/professionals/:id/aadhaar', validate(aadhaarReviewSchema), reviewAadhaar);
router.patch('/professionals/:id/decision', validate(decisionSchema), decide);
router.delete('/professionals/:id', validate(removeSchema), removeProfessional);
export default router;
