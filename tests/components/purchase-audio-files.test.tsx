import { PurchaseAudioFiles } from "@/components/purchase-audio-files";
import { fireEvent, render } from "@testing-library/react-native";

const files = [
  { id: "file-1", name: "Episode 1" },
  { id: "file-2", name: "Episode 2" },
];

const renderSheet = (downloadedIds?: ReadonlySet<string>) =>
  render(
    <PurchaseAudioFiles
      files={files}
      onPlay={jest.fn()}
      activeResourceId={null}
      downloadedIds={downloadedIds}
    />,
  );

describe("PurchaseAudioFiles", () => {
  it("marks the episodes kept for offline listening", () => {
    const { getByTestId, queryByTestId } = renderSheet(new Set(["file-1"]));

    fireEvent.press(getByTestId("purchase-audio-files"));

    expect(getByTestId("purchase-audio-file-file-1-offline")).toBeTruthy();
    expect(queryByTestId("purchase-audio-file-file-2-offline")).toBeNull();
  });

  it("shows no offline marks before anything is downloaded", () => {
    const { getByTestId, queryByTestId } = renderSheet();

    fireEvent.press(getByTestId("purchase-audio-files"));

    expect(queryByTestId("purchase-audio-file-file-1-offline")).toBeNull();
    expect(getByTestId("purchase-audio-file-file-1")).toBeTruthy();
  });
});
