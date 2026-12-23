import {
  isStaffPdfMarketplace,
  STAFF_PDF_MARKETPLACE_LABELS,
  type StaffPdfMarketplace,
} from "../lib/staffPdfMarketplace";

export default function StaffPdfMarketplaceSelect({
  label,
  value,
  pending = false,
  disabled = false,
  onChange,
}: {
  label: string;
  value?: StaffPdfMarketplace;
  pending?: boolean;
  disabled?: boolean;
  onChange: (channel: StaffPdfMarketplace) => void;
}) {
  return (
    <select aria-label={label} value={value ?? ""} disabled={disabled}
      className="ui-inline-select" data-unassigned={!value || undefined} title={value ? STAFF_PDF_MARKETPLACE_LABELS[value] : pending ? "Origem a revisar" : "Plataforma"}
      onChange={event => {
        const channel = event.target.value;
        if (isStaffPdfMarketplace(channel)) onChange(channel);
      }}>
      <option value="" disabled>{pending ? "Origem a revisar" : "Plataforma"}</option>
      {Object.entries(STAFF_PDF_MARKETPLACE_LABELS).map(([channel, name]) =>
        <option value={channel} key={channel}>{name}</option>)}
    </select>
  );
}
