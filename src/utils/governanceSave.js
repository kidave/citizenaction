import { toast } from "sonner";

/**
 * Close after the database write succeeds, then refresh related views.
 * A refresh failure must not make a completed save look unsuccessful.
 */
export async function completeGovernanceSave({
  onOpenChange,
  onSaved,
  result,
  successMessage,
  refreshWarningMessage = "Saved, but the latest data could not be refreshed.",
}) {
  onOpenChange?.(false);
  toast.success(successMessage);

  try {
    await onSaved?.(result);
  } catch (error) {
    const detail = error?.message ? ` ${error.message}` : "";
    toast.warning(`${refreshWarningMessage}${detail}`);
  }
}
