/** pi's text is drawn for a terminal. The page shows it without the rules and side bars. */
export const plain = (text: string) =>
	text
		.split("\n")
		.map((line) => line.replace(/^\s*[│┃] {0,4}/, "").replace(/^\s*[─━═]{2,}\s*|\s*[─━═]{2,}\s*$/g, "").replace(/^\s*[┌└├╭╰][─┐┘┤╮╯]*\s*$/, ""))
		.join("\n")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
