/** Where the Wayfinder button leads. A drive under way is never ended by it: that takes the End button. */
export function homeStage(drive: { running: boolean; progress: number; arrived: boolean } | null): "ask" | "drive" {
  return drive !== null && !drive.arrived && (drive.running || drive.progress > 0) ? "drive" : "ask";
}
