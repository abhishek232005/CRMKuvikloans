import { z } from 'zod';
import { CustomerLifecycleStatus } from '../constants/enums';

export const CUSTOMER_EMPLOYMENT_TYPES = [
  'Salary',
  'Self Employed',
  'Professional',
] as const;

const lifecycleStatuses = Object.values(CustomerLifecycleStatus) as [
  string,
  ...string[],
];

/** Single source of truth for Customer create and partial-update validation. */
export const customerInput = z.object({
  fullName: z.string().min(2).max(180),
  mobile: z.string().min(8).max(20),
  alternateMobile: z.string().max(20).optional(),
  email: z.string().email().optional(),
  dob: z.string().optional(),
  gender: z.string().max(30).optional(),
  pan: z.string().min(10).max(20).optional(),
  aadhaarLastFour: z.string().regex(/^\d{4}$/).optional(),
  aadhaarStatus: z.string().max(40).optional(),
  occupation: z.string().max(100).optional(),
  employmentType: z.enum(CUSTOMER_EMPLOYMENT_TYPES).optional(),
  professionalType: z.enum(['CA', 'Doctor']).optional(),
  registrationNumber: z.string().max(100).optional(),
  organizationName: z.string().max(180).optional(),
  designation: z.string().max(100).optional(),
  workLocation: z.string().max(255).optional(),
  businessAddress: z.string().max(2000).optional(),
  businessVintageMonths: z.coerce.number().int().nonnegative().max(1200).optional(),
  netReceipt: z.coerce.number().nonnegative().optional(),
  existingEmi: z.coerce.number().nonnegative().optional(),
  monthlyIncome: z.coerce.number().nonnegative().optional(),
  annualIncome: z.coerce.number().nonnegative().optional(),
  existingLoans: z.coerce.number().nonnegative().optional(),
  creditCardOutstanding: z.coerce.number().nonnegative().optional(),
  bankingRelationship: z.string().max(255).optional(),
  itrDetails: z.string().max(255).optional(),
  gstDetails: z.string().max(255).optional(),
  msmeDetails: z.string().max(255).optional(),
  creditScore: z.coerce.number().int().min(300).max(900).optional(),
  addressLine: z.string().max(2000).optional(),
  city: z.string().max(100).optional(),
  state: z.string().max(100).optional(),
  pincode: z.string().max(12).optional(),
  sourceId: z.string().uuid().optional(),
  campaignId: z.string().uuid().optional(),
  branchId: z.string().uuid().optional(),
  assignedRmId: z.string().uuid().optional(),
  preferredProductId: z.string().uuid().optional(),
  requestedLoanAmount: z.coerce.number().nonnegative().optional(),
  documentPending: z.boolean().optional(),
  remark: z.string().max(3000).optional(),
  intakeLeadId: z.string().uuid().optional(),
  loanTenureMonths: z.coerce.number().int().positive().max(600).optional(),
  loanPurpose: z.string().max(1000).optional(),
  tags: z.array(z.string().max(40)).max(20).optional(),
  lifecycleStatus: z.enum(lifecycleStatuses).optional(),
});

/** Customer intake creation always includes the minimum data needed for its Lead. */
export const customerCreateInput = customerInput.extend({
  employmentType: z.enum(CUSTOMER_EMPLOYMENT_TYPES),
  sourceId: z.string().uuid(),
  campaignId: z.string().uuid(),
  preferredProductId: z.string().uuid(),
  requestedLoanAmount: z.coerce.number().positive(),
});
