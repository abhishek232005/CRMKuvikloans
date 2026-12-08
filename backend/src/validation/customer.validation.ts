import { z } from 'zod';
import { CustomerLifecycleStatus } from '../constants/enums';

export const CUSTOMER_EMPLOYMENT_TYPES = [
  'Salary',
  'Self Employed',
  'Professional',
] as const;
export const CUSTOMER_FOLLOW_UP_STATUSES = {
  'Meeting / Discussion': ['First Meeting Pending', 'Meeting Pending', 'Meeting Done', 'Discussion Pending', 'Discussion Done'],
  Documents: ['Documents Pending', 'Documents Partially Received', 'Documents Received', 'Documents Verified'],
  Login: ['Login Pending', 'Login Done', 'Login Under Process'],
  Credit: ['Credit Pending', 'Credit Query Raised', 'Query Resolved', 'Credit Approved'],
  Sanction: ['Sanction Pending', 'Sanctioned'],
  Disbursement: ['Disbursement Pending', 'Part Disbursement', 'Fully Disbursement'],
  'Rejected / Rework': ['Rejected', 'Rework Required', 'Alternative Lender Required', 'Customer Withdrawn'],
} as const;
export const CUSTOMER_LOAN_TYPES = ['Personal Loan', 'Business Loan', 'Home Loan', 'LAP / Mortgage Loan', 'Professional Loan', 'CC / OD / Working Capital', 'Commercial Purchase Loan', 'New Car Loan', 'Used Car Loan', 'Insurance', 'Credit Card', 'Other'] as const;

const lifecycleStatuses = Object.values(CustomerLifecycleStatus) as [
  string,
  ...string[],
];

/** Single source of truth for Customer create and partial-update validation. */
export const customerInput = z.object({
  fullName: z.string().min(2).max(180),
  mobile: z.string().regex(/^\d{10}$/, 'Mobile must be exactly 10 digits'),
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
  leadSourceType: z.enum(['Employed', 'Connected', 'Online', 'Branch', 'DSA']).optional(),
  employeeName: z.string().max(180).optional(),
  channelName: z.string().max(180).optional(),
  onlineSourceName: z.string().max(180).optional(),
  campaignId: z.string().uuid().optional(),
  branchId: z.string().uuid().optional(),
  assignedRmId: z.string().uuid().optional(),
  preferredProductId: z.string().uuid().optional(),
  preferredLoanType: z.enum(CUSTOMER_LOAN_TYPES).optional(),
  followUpType: z.enum(Object.keys(CUSTOMER_FOLLOW_UP_STATUSES) as [keyof typeof CUSTOMER_FOLLOW_UP_STATUSES, ...(keyof typeof CUSTOMER_FOLLOW_UP_STATUSES)[]]).optional(),
  currentStatus: z.string().max(80).optional(),
  requestedLoanAmount: z.coerce.number().nonnegative().optional(),
  remark: z.string().max(3000).optional(),
  intakeLeadId: z.string().uuid().optional(),
  loanTenureMonths: z.coerce.number().int().positive().max(600).optional(),
  loanPurpose: z.string().max(1000).optional(),
  tags: z.array(z.string().max(40)).max(20).optional(),
  lifecycleStatus: z.enum(lifecycleStatuses).optional(),
});

function validateWorkflow(data: { followUpType?: keyof typeof CUSTOMER_FOLLOW_UP_STATUSES; currentStatus?: string }, ctx: z.RefinementCtx) {
  if (data.followUpType !== undefined && data.currentStatus !== undefined && !(CUSTOMER_FOLLOW_UP_STATUSES[data.followUpType] as readonly string[]).includes(data.currentStatus)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['currentStatus'], message: 'Current status must match the follow-up type' });
  }
  if ((data.followUpType === undefined) !== (data.currentStatus === undefined)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['currentStatus'], message: 'Follow-up type and current status must be supplied together' });
  }
}
/** Paired workflow fields used when updating the customer linked to a shared lead. */
export const leadFollowUpUpdateInput = z.object({
  followUpType: z.enum(Object.keys(CUSTOMER_FOLLOW_UP_STATUSES) as [keyof typeof CUSTOMER_FOLLOW_UP_STATUSES, ...(keyof typeof CUSTOMER_FOLLOW_UP_STATUSES)[]]),
  currentStatus: z.string().min(1).max(80),
}).superRefine(validateWorkflow);
function validateCustomLoanType(data: { preferredLoanType?: string; loanPurpose?: string }, ctx: z.RefinementCtx) {
  if (data.preferredLoanType === 'Other' && !data.loanPurpose?.trim()) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['loanPurpose'], message: 'Enter the custom loan type' });
}
function validateLeadSourceDetails(data: { leadSourceType?: string; employeeName?: string; channelName?: string; onlineSourceName?: string }, ctx: z.RefinementCtx) {
  if (!data.leadSourceType) return;
  const field = data.leadSourceType === 'Employed' ? 'employeeName' : data.leadSourceType === 'Online' ? 'onlineSourceName' : 'channelName';
  if (!data[field]?.trim()) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [field], message: `${field} is required for this lead source` });
}
export const customerUpdateInput = customerInput.partial().superRefine((data, ctx) => { validateWorkflow(data, ctx); validateCustomLoanType(data, ctx); validateLeadSourceDetails(data, ctx); });

/** Customer intake creation always includes the minimum data needed for its Lead. */
export const customerCreateInput = customerInput.extend({
  employmentType: z.enum(CUSTOMER_EMPLOYMENT_TYPES),
  leadSourceType: z.enum(['Employed', 'Connected', 'Online', 'Branch', 'DSA']),
  employeeName: z.string().min(1).max(180).optional(),
  channelName: z.string().min(1).max(180).optional(),
  onlineSourceName: z.string().min(1).max(180).optional(),
  preferredLoanType: z.enum(CUSTOMER_LOAN_TYPES),
  requestedLoanAmount: z.coerce.number().positive(),
  followUpType: z.enum(Object.keys(CUSTOMER_FOLLOW_UP_STATUSES) as [keyof typeof CUSTOMER_FOLLOW_UP_STATUSES, ...(keyof typeof CUSTOMER_FOLLOW_UP_STATUSES)[]]),
  currentStatus: z.string().min(1).max(80),
}).superRefine((data, ctx) => {
  validateCustomLoanType(data, ctx);
  validateLeadSourceDetails(data, ctx);
  const field = data.leadSourceType === 'Employed' ? 'employeeName' : data.leadSourceType === 'Online' ? 'onlineSourceName' : 'channelName';
  if (!data[field]?.trim()) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [field], message: `${field} is required for this lead source` });
  if (!(CUSTOMER_FOLLOW_UP_STATUSES[data.followUpType] as readonly string[]).includes(data.currentStatus)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['currentStatus'], message: 'Current status must match the follow-up type' });
  // An intake enquiry has no verified payment amount.  A completed
  // disbursement must be recorded from its Lead/Application workflow so the
  // immutable attribution and actual amount are captured in the ledger.
  if (data.currentStatus === 'Fully Disbursement') ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['currentStatus'], message: 'Record a fully disbursed loan from the Lead follow-up or Application workflow with its actual disbursed amount' });
});
