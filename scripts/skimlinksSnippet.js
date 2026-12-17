// Publisher script from the Skimlinks hub. It only runs on swiftscan.store.
// amazon.com and amzn.to are excluded so existing Amazon Associates tags
// (auburnfamilyn-20) stay on the link. Skimlinks matches these as substrings
// of the hostname after stripping a leading "www.", so subdomains are covered.
export const SKIMLINKS_SCRIPT_SRC = "https://s.skimresources.com/js/314907X1803746.skimlinks.js";

export const SKIMLINKS_SNIPPET = `<script type="text/javascript">
var skimlinks_settings = { skimlinks_exclude: ["amazon.com", "amzn.to"] };
</script>
<script type="text/javascript" src="${SKIMLINKS_SCRIPT_SRC}"></script>`;
