export const CATEGORIES = [
  { value: "power_tools", label: "Power tools" },
  { value: "hand_tools", label: "Hand tools" },
  { value: "garden", label: "Garden" },
  { value: "kitchen", label: "Kitchen" },
  { value: "camping", label: "Camping" },
  { value: "cleaning", label: "Cleaning" },
  { value: "other", label: "Other" },
] as const;

export const CONDITIONS = [
  { value: "like_new", label: "Like new" },
  { value: "good", label: "Good" },
  { value: "fair", label: "Fair" },
  { value: "well_used", label: "Well used" },
] as const;

export type Category = (typeof CATEGORIES)[number]["value"];
export type Condition = (typeof CONDITIONS)[number]["value"];

export function categoryLabel(value: Category): string {
  return (
    CATEGORIES.find((category) => category.value === value)?.label ?? value
  );
}

export function conditionLabel(value: Condition): string {
  return (
    CONDITIONS.find((condition) => condition.value === value)?.label ?? value
  );
}

export const LOAN_STATUS_LABEL = {
  pending: "Waiting for an answer",
  approved: "Approved",
  declined: "Declined",
  cancelled: "Cancelled",
  returned: "Returned",
} as const;
