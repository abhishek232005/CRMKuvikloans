export const employmentTypes = [
  "Salary",
  "Professional",
  "Self Employed",
] as const;

export type EmploymentType = (typeof employmentTypes)[number];

export const loanTypes = ["Personal Loan", "Business Loan", "Home Loan", "LAP / Mortgage Loan", "Professional Loan", "CC / OD / Working Capital", "Commercial Purchase Loan", "New Car Loan", "Used Car Loan", "Insurance", "Credit Card", "Other"] as const;
export const followUpStatuses = {
  "Meeting / Discussion": ["First Meeting Pending", "Meeting Pending", "Meeting Done", "Discussion Pending", "Discussion Done"],
  Documents: ["Documents Pending", "Documents Partially Received", "Documents Received", "Documents Verified"],
  Login: ["Login Pending", "Login Done", "Login Under Process"],
  Credit: ["Credit Pending", "Credit Query Raised", "Query Resolved", "Credit Approved"],
  Sanction: ["Sanction Pending", "Sanctioned"],
  Disbursement: ["Disbursement Pending", "Part Disbursement", "Fully Disbursement"],
  "Rejected / Rework": ["Rejected", "Rework Required", "Alternative Lender Required", "Customer Withdrawn"],
} as const;
export type FollowUpType = keyof typeof followUpStatuses;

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
  preferredLoanType: string;
  otherLoanName: string;
  otherProductId: string;
  followUpType: string;
  currentStatus: string;
  leadSourceType: string;
  employeeName: string;
  employeeNameOther: string;
  channelName: string;
  onlineSourceName: string;
  onlineSourceOther: string;
  remark: string;
  lifecycleStatus: "ACTIVE" | "INACTIVE";
  documentPending: "yes" | "no";
  intakeLeadId: string;
};

export type CustomerFormSource = Partial<
  Record<keyof CustomerFormValues, string | number | boolean | null | undefined>
> & {
  loanPurpose?: string | null;
  preferredProduct?: { name?: string };
  intakeLead?: { id?: string; snapshot?: { notes?: string } };
};

export const emptyCustomerFormValues: CustomerFormValues = {
  fullName: "",
  mobile: "",
  email: "",
  employmentType: "",
  professionalType: "",
  registrationNumber: "",
  organizationName: "",
  designation: "",
  gstDetails: "",
  msmeDetails: "",
  workLocation: "",
  businessAddress: "",
  businessVintageMonths: "",
  netReceipt: "",
  existingEmi: "",
  monthlyIncome: "",
  addressLine: "",
  city: "",
  state: "",
  pincode: "",
  requestedLoanAmount: "",
  preferredProductId: "",
  preferredLoanType: "",
  otherLoanName: "",
  otherProductId: "",
  followUpType: "",
  currentStatus: "",
  leadSourceType: "",
  employeeName: "",
  employeeNameOther: "",
  channelName: "",
  onlineSourceName: "",
  onlineSourceOther: "",
  remark: "",
  lifecycleStatus: "ACTIVE",
  documentPending: "yes",
  intakeLeadId: "",
};

const asText = (value: string) => value.trim() || undefined;
const asNumber = (value: string) => (value === "" ? undefined : Number(value));
const assignDefined = (
  target: Record<string, unknown>,
  values: Record<string, unknown>,
) => {
  for (const [key, value] of Object.entries(values))
    if (value !== undefined) target[key] = value;
};

export function customerFormValues(
  source?: CustomerFormSource,
): CustomerFormValues {
  const values = { ...emptyCustomerFormValues };
  for (const [key, value] of Object.entries(source ?? {})) {
    if (key in values && value !== undefined && value !== null)
      (values as Record<string, string>)[key] = String(value);
  }
  values.documentPending = source?.documentPending === false ? "no" : "yes";
  values.lifecycleStatus =
    source?.lifecycleStatus === "INACTIVE" ? "INACTIVE" : "ACTIVE";
  values.remark = source?.intakeLead?.snapshot?.notes ?? values.remark;
  values.preferredLoanType = String(source?.preferredLoanType ?? source?.preferredProduct?.name ?? values.preferredLoanType);
  values.otherLoanName = source?.loanPurpose ?? values.otherLoanName;
  values.intakeLeadId = source?.intakeLead?.id ?? values.intakeLeadId;
  const employeeChoices = [
    "Vivek K Pandey Sir",
    "Kunal Sir",
    "Pankaj Kumawat",
    "Radha Koli",
    "Disha Sanwariya",
    "Sahil Sain",
    "Jyoti Mishra",
    "Fardeen Khan",
    "Anil Kumar",
    "Tamanna Ojwani",
    "Divya Nawal",
  ];
  if (
    values.leadSourceType === "Employed" &&
    values.employeeName &&
    !employeeChoices.includes(values.employeeName)
  ) {
    values.employeeNameOther = values.employeeName;
    values.employeeName = "Other";
  }
  const onlineChoices = ["Website", "WhatsApp", "Google", "Branch", "DSA"];
  if (
    values.leadSourceType === "Online" &&
    values.onlineSourceName &&
    !onlineChoices.includes(values.onlineSourceName)
  ) {
    values.onlineSourceOther = values.onlineSourceName;
    values.onlineSourceName = "Other";
  }
  return values;
}

export function validateCustomerForm(
  values: CustomerFormValues,
  edit: boolean,
) {
  const errors: Record<string, string> = {};
  const mobileDigits = values.mobile.replace(/\D/g, "");
  if (!edit && !values.fullName.trim())
    errors.fullName = "Full name is required.";
  if (values.fullName && values.fullName.trim().length < 2)
    errors.fullName = "Full name must be at least 2 characters.";
  if (!edit && !values.mobile.trim()) errors.mobile = "Mobile is required.";
  if (values.mobile && !/^\d{10}$/.test(values.mobile))
    errors.mobile = "Mobile must be exactly 10 digits.";
  if (values.email && !/^\S+@\S+\.\S+$/.test(values.email))
    errors.email = "Enter a valid email address.";
  if (!edit) {
    if (!employmentTypes.includes(values.employmentType as EmploymentType))
      errors.employmentType = "Select an employment type.";
    if (
      values.requestedLoanAmount === "" ||
      !Number.isFinite(Number(values.requestedLoanAmount)) ||
      Number(values.requestedLoanAmount) <= 0
    )
      errors.requestedLoanAmount =
        "Loan amount is required and must be greater than zero.";
    if (!values.preferredLoanType)
      errors.preferredLoanType = "Select a loan type.";
    else if (!loanTypes.includes(values.preferredLoanType as typeof loanTypes[number]))
      errors.preferredLoanType = "Select a valid loan type.";
    if (!values.followUpType || !(values.followUpType in followUpStatuses)) errors.followUpType = "Select a follow-up type.";
    if (!(followUpStatuses[values.followUpType as FollowUpType] ?? []).includes(values.currentStatus as never)) errors.currentStatus = "Select a valid status for the follow-up type.";
    if (!["Employed", "Channel", "Online"].includes(values.leadSourceType))
      errors.leadSourceType = "Select a lead source.";
    if (values.leadSourceType === "Employed" && !values.employeeName.trim())
      errors.employeeName = "Select an employee.";
    if (values.employeeName === "Other" && !values.employeeNameOther.trim())
      errors.employeeNameOther = "Enter employee name.";
    if (values.leadSourceType === "Channel" && !values.channelName.trim())
      errors.channelName = "Enter a channel name.";
    if (values.leadSourceType === "Online" && !values.onlineSourceName.trim())
      errors.onlineSourceName = "Select an online source.";
    if (values.onlineSourceName === "Other" && !values.onlineSourceOther.trim())
      errors.onlineSourceOther = "Enter source name.";
  }
  if (values.preferredLoanType === "Other" && !values.otherLoanName.trim())
    errors.otherLoanName = "Enter the loan name.";
  if (values.followUpType || values.currentStatus) {
    if (!(followUpStatuses[values.followUpType as FollowUpType] ?? []).includes(values.currentStatus as never)) errors.currentStatus = "Select a valid status for the follow-up type.";
  }
  if (
    values.employmentType &&
    !employmentTypes.includes(values.employmentType as EmploymentType)
  )
    errors.employmentType = "Select a valid employment type.";
  if (
    values.employmentType === "Professional" &&
    !["CA", "Doctor"].includes(values.professionalType)
  )
    errors.professionalType = "Select CA or Doctor.";
  for (const field of [
    "monthlyIncome",
    "existingEmi",
    "requestedLoanAmount",
  ] as const) {
    if (
      values[field] !== "" &&
      (!Number.isFinite(Number(values[field])) || Number(values[field]) < 0)
    )
      errors[field] = "Enter a non-negative amount.";
  }
  return errors;
}

/** Builds only fields the visible employment section owns, keeping legacy data intact. */
export function customerPayload(values: CustomerFormValues, edit: boolean) {
  const payload: Record<string, unknown> = {};
  assignDefined(payload, {
    fullName: asText(values.fullName),
    mobile: asText(values.mobile),
    email: asText(values.email),
    employmentType: asText(values.employmentType),
    addressLine: asText(values.addressLine),
    city: asText(values.city),
    state: asText(values.state),
    pincode: asText(values.pincode),
    requestedLoanAmount: asNumber(values.requestedLoanAmount),
    preferredLoanType: asText(values.preferredLoanType),
    followUpType: asText(values.followUpType),
    currentStatus: asText(values.currentStatus),
    loanPurpose: values.preferredLoanType === "Other" ? asText(values.otherLoanName) : values.preferredLoanType ? "" : undefined,
    leadSourceType: asText(values.leadSourceType),
    employeeName: asText(
      values.employeeName === "Other"
        ? values.employeeNameOther
        : values.employeeName,
    ),
    channelName: asText(values.channelName),
    onlineSourceName: asText(
      values.onlineSourceName === "Other"
        ? values.onlineSourceOther
        : values.onlineSourceName,
    ),
    remark: asText(values.remark),
    documentPending: values.documentPending === "yes",
    intakeLeadId: asText(values.intakeLeadId),
  });
  if (!edit) {
    payload.fullName = values.fullName.trim();
    payload.mobile = values.mobile.trim();
  }
  if (values.employmentType === "Salary") {
    assignDefined(payload, {
      organizationName: asText(values.organizationName),
      monthlyIncome: asNumber(values.monthlyIncome),
      existingEmi: asNumber(values.existingEmi),
      workLocation: asText(values.workLocation),
    });
  }
  if (values.employmentType === "Professional") {
    assignDefined(payload, {
      professionalType: asText(values.professionalType),
      registrationNumber: asText(values.registrationNumber),
      businessAddress: asText(values.businessAddress),
      businessVintageMonths: asNumber(values.businessVintageMonths),
      netReceipt: asNumber(values.netReceipt),
      existingEmi: asNumber(values.existingEmi),
    });
  }
  if (values.employmentType === "Self Employed") {
    assignDefined(payload, {
      organizationName: asText(values.organizationName),
      designation: asText(values.designation),
      gstDetails: asText(values.gstDetails),
      msmeDetails: asText(values.msmeDetails),
      businessAddress: asText(values.businessAddress),
    });
  }
  return payload;
}
