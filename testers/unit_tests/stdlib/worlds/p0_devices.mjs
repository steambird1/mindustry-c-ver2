/*
 * Reusable P0 fixture: message, switch, container and liquid container in a
 * stable link order, with initial item/liquid/health values for link.h and
 * block.h behavior tests.
 */
export default {
	ticks: 8,
	devices: [
		{ name: 'message1', block: 'message', x: 10, y: 10 },
		{ name: 'switch1', block: 'switch', x: 12, y: 10, enabled: false },
		{ name: 'container1', block: 'container', x: 14, y: 10, items: { copper: 20, lead: 5 }, health: 30 },
		{ name: 'tank1', block: 'liquid-container', x: 16, y: 10, liquids: { water: 5 } }
	],
	links: {
		proc1: ['message1', 'switch1', 'container1', 'tank1']
	}
};
