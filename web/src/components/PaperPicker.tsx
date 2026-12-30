import { t } from "../i18n";
import { PAPER_THEME_IDS, paperName } from "../theme/catalog";
import { readerPalette, resolvePaper } from "../theme/palette";
import { paperTheme } from "../theme/preferences";
import Tiles from "./Tiles";

export default function PaperPicker() {
    return (
        <Tiles
            name="paper"
            label={t.reader.appearance}
            preference={paperTheme}
            choices={PAPER_THEME_IDS}
            caption={paperName}
        >
            {(id) => (
                <span
                    class="paper-preview"
                    style={readerPalette(resolvePaper(id)).style}
                >
                    Aa 译
                </span>
            )}
        </Tiles>
    );
}
