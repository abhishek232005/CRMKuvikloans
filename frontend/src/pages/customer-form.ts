export const employmentTypes = ['Salary', 'Professional', 'Self Employed'] as const;

export type EmploymentType = (typeof employmentTypes)[number];

export type CustomerFormValues = {
  fullName: string;
  mobile: string;
  email: string;
  employmentType: string;
  professionalType: string;
  registrationNumber: string;
  organizationName: string;
  designation: string;
  gstDetails: string;
  msmeDetails: string;
  workLocation: string;
  businessAddress: string;
  businessVintageMonths: string;
  netReceipt: string;
  existingEmi: string;
  monthlyIncome: string;
  addressLine: string;
  city: string;
  state: string;
  pincode: string;
  requestedLoanAmount: string;
  preferredProductId: string;
  sourceId: string;
  campaignId: string;
  remark: string;
  lifecycleStatus: 'ACTIVE' | 'INACTIVE';
  documentPending: 'yes' | 'no';
  intakeLeadId: string;
};

export type CustomerFormSource = Partial<Record<keyof CustomerFormValues, string | number | boolean | null | undefined>> & {
  intakeLead?: { id?: string; snapshot?: { notes?: string } };
};

export const emptyCustomerFormValues: CustomerFormValues = {
  fullName: '', mobile: '', email: '', employmentType: '', professionalType: '', registrationNumber: '', organizationName: '', designation: '', gstDetails: '', msmeDetails: '', workLocation: '',
  businessAddress: '', businessVintageMonths: '', netReceipt: '', existingEmi: '', monthlyIncome: '',
  addressLine: '', city: '', state: '', pincode: '', requestedLoanAmount: '', preferredProductId: '', sourceId: '',
  campaignId: '', remark: '', lifecycleStatus: 'ACTIVE', documentPending: 'yes', intakeLeadId: '',
};

const asText = (value: string) => value.trim() || undefined;
const asNumber = (value: string) => value === '' ? undefined : Number(value);
const assignDefined = (target: Record<string, unknown>, values: Record<string, unknown>) => {
  for (const [key, value] of Object.entries(values)) if (value !== undefined) target[key] = value;
};

export function customerFormValues(source?: CustomerFormSource): CustomerFormValues {
  const values = { ...emptyCustomerFormValues };
  for (const [key, value] of Object.entries(source ?? {})) {
    if (key in values && value !== undefined && value !== null) (values as Record<string, string>)[key] = String(value);
  }
  values.documentPending = source?.documentPending === false ? 'no' : 'yes';
  values.lifecycleStatus = source?.lifecycleStatus === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE';
  values.remark = source?.intakeLead?.snapshot?.notes ?? values.remark;
  values.intakeLeadId = source?.intakeLead?.id ?? values.intakeLeadId;
  return values;
}

export function validateCustomerForm(values: CustomerFormValues, edit: boolean) {
  const errors: Record<string, string> = {};
  const mobileDigits = values.mobile.replace(/\D/g, '');
  if (!edit && !values.fullName.trim()) errors.fullName = 'Full name is required.';
  if (values.fullName && values.fullName.trim().length < 2) errors.fullName = 'Full name must be at least 2 characters.';
  if (!edit && !values.mobile.trim()) errors.mobile = 'Mobile is required.';
  if (values.mobile && (mobileDigits.length < 8 || values.mobile.length > 20)) errors.mobile = 'Enter a valid mobile number.';
  if (values.email && !/^\S+@\S+\.\S+$/.test(values.email)) errors.email = 'Enter a valid email address.';
  if (!edit) {
    if (!employmentTypes.includes(values.employmentType as EmploymentType)) errors.employmentType = 'Select an employment type.';
    if (values.requestedLoanAmount === '' || !Number.isFinite(Number(values.requestedLoanAmount)) || Number(values.requestedLoanAmount) <= 0) errors.requestedLoanAmount = 'Loan amount is required and must be greater than zero.';
    if (!values.preferredProductId) errors.preferredProductId = 'Select a loan type.';
    if (!values.sourceId) errors.sourceId = 'Select a lead source.';
    if (!values.campaignId) errors.campaignId = 'Select a channel or campaign.';
  }
  if (values.employmentType && !employmentTypes.includes(values.employmentType as EmploymentType)) errors.employmentType = 'Select a valid employment type.';
  if (values.employmentType === 'Professional' && !['CA', 'Doctor'].includes(values.professionalType)) errors.professionalType = 'Select CA or Doctor.';
  for (const field of ['monthlyIncome', 'existingEmi', 'requestedLoanAmount'] as const) {
    if (values[field] !== '' && (!Number.isFinite(Number(values[field])) || Number(values[field]) < 0)) errors[field] = 'Enter a non-negative amount.';
  }
  return errors;
}

/** Builds only fields the visible employment section owns, keeping legacy data intact. */
export function customerPayload(values: CustomerFormValues, edit: boolean) {
  const payload: Record<string, unknown> = {};
  assignDefined(payload, {
    fullName: asText(values.fullName), mobile: asText(values.mobile), email: asText(values.email),
    employmentType: asText(values.employmentType), addressLine: asText(values.addressLine), city: asText(values.city),
    state: asText(values.state), pincode: asText(values.pincode), requestedLoanAmount: asNumber(values.requestedLoanAmount),
    preferredProductId: asText(values.preferredProductId), sourceId: asText(values.sourceId), campaignId: asText(values.campaignId),
    remark: asText(values.remark), documentPending: values.documentPending === 'yes', intakeLeadId: asText(values.intakeLeadId),
  });
  if (!edit) { payload.fullName = values.fullName.trim(); payload.mobile = values.mobile.trim(); }
  if (values.employmentType === 'Salary') {
    assignDefined(payload, { organizationName: asText(values.organizationName), monthlyIncome: asNumber(values.monthlyIncome), existingEmi: asNumber(values.existingEmi), workLocation: asText(values.workLocation) });
  }
  if (values.employmentType === 'Professional') {
    assignDefined(payload, { professionalType: asText(values.professionalType), registrationNumber: asText(values.registrationNumber), businessAddress: asText(values.businessAddress), businessVintageMonths: asNumber(values.businessVintageMonths), netReceipt: asNumber(values.netReceipt), existingEmi: asNumber(values.existingEmi) });
  }
  if (values.employmentType === 'Self Employed') {
    assignDefined(payload, { organizationName: asText(values.organizationName), designation: asText(values.designation), gstDetails: asText(values.gstDetails), msmeDetails: asText(values.msmeDetails), businessAddress: asText(values.businessAddress) });
  }
  return payload;
}
