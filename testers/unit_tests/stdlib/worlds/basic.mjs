/*
 * A tiny reusable world preset for both standard-library backends:
 * one message board and one switch that starts disabled.
 */
export default {
	ticks: 8,
	devices: [
		{ name: 'message1', block: 'message', x: 10, y: 10 },
		{ name: 'switch1', block: 'switch', x: 12, y: 10, enabled: false }
	]
};
