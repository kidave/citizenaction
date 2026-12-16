export const GOVERNANCE_DISPLAY_DEFAULTS = Object.freeze({
  displayTerm: false,
  displayDepartment: false,
  displayContact: false,
  displayGeography: false,
  displayBoundary: false,
  displayPosition: true,
  displayAddress: false,
  displayPositionContact: false,
  displayPositionAddress: false,
  displayPositionBoundary: false,
  displayAppointmentContact: false,
  displayAppointmentAddress: false,
  displayAppointmentBoundary: false,
  displayAppointmentPoliticalParty: false,
});

export function getGovernanceDisplaySettings(record = {}) {
  return {
    displayTerm: Boolean(record?.display_term),
    displayDepartment: Boolean(record?.display_department),
    displayContact: Boolean(record?.display_contact),
    displayGeography: Boolean(record?.display_geography),
    displayBoundary: Boolean(record?.display_boundary),
    displayPosition: Boolean(record?.display_position),
    displayAddress: Boolean(record?.display_address),
    displayPositionContact: Boolean(record?.display_position_contact),
    displayPositionAddress: Boolean(record?.display_position_address),
    displayPositionBoundary: Boolean(record?.display_position_boundary),
    displayAppointmentContact: Boolean(record?.display_appointment_contact),
    displayAppointmentAddress: Boolean(record?.display_appointment_address),
    displayAppointmentBoundary: Boolean(record?.display_appointment_boundary),
    displayAppointmentPoliticalParty: Boolean(record?.display_appointment_political_party),
  };
}
