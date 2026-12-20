/*
 * Reusable UI test preset: a message board, three momentary switches
 * (up/down/ok) and one logic display.
 */
export default {
	ticks: 8,
	devices: [
		{ name: 'message1', block: 'message', x: 10, y: 10 },
		{ name: 'switch1', block: 'switch', x: 12, y: 10, enabled: false },
		{ name: 'switch2', block: 'switch', x: 14, y: 10, enabled: false },
		{ name: 'switch3', block: 'switch', x: 16, y: 10, enabled: false },
		{ name: 'display1', block: 'logic-display', x: 18, y: 10 }
	],
	links: {
		proc1: ['message1', 'switch1', 'switch2', 'switch3', 'display1']
	}
};
