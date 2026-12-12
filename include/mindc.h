/*
Standard header for Mindustry-C. This is used for linter.
*/

#ifndef _MINDC_H
#define _MINDC_H

#ifndef __MINDUSTRY__

#define near

typedef const char* string_t;
typedef unsigned int content_t;
typedef unsigned int device;
typedef volatile void* null_t;

typedef content_t item_t, liquid_t, unit_t, block_t;

const item_t copper = 0;
const item_t lead = 1;
const item_t coal = 2;
const item_t graphite = 3;
const item_t scrap = 4;
const item_t sand = 5;
const item_t pyratite = 6;
const item_t silicon = 7;
const item_t spore_pod = 8;
const item_t blast_compound = 9;
const item_t titanium = 10;
const item_t plastanium = 11;
const item_t thorium = 12;
const item_t phase_fabric = 13;
const item_t surge_alloy = 14;
const item_t beryllium = 15;
const item_t tungsten = 16;
const item_t oxide = 17;
const item_t carbide = 18;

const liquid_t water = 19;
const liquid_t slag = 20;
const liquid_t oil = 21;
const liquid_t cryofluid = 22;
const liquid_t neoplasm = 23;
const liquid_t gallium = 24;
const liquid_t ozone = 25;
const liquid_t hydrogen = 26;
const liquid_t cyanogen = 27;
const liquid_t nitrogen = 28;

const block_t core_shard = 29;
const block_t core_foundation = 30;
const block_t core_nucleus = 31;
const block_t core_bastion = 32;
const block_t core_acropolis = 33;
const block_t mechanical_drill = 34;
const block_t pneumatic_drill = 35;
const block_t laser_drill = 36;
const block_t blast_drill = 37;
const block_t water_extractor = 38;
const block_t cultivator = 39;
const block_t oil_extractor = 40;
const block_t conveyor = 41;
const block_t titanium_conveyor = 42;
const block_t plastanium_conveyor = 43;
const block_t armored_conveyor = 44;
const block_t junction = 45;
const block_t bridge_conveyor = 46;
const block_t phase_conveyor = 47;
const block_t sorter = 48;
const block_t inverted_sorter = 49;
const block_t router = 50;
const block_t distributor = 51;
const block_t overflow_gate = 52;
const block_t underflow_gate = 53;
const block_t mass_driver = 54;
const block_t conduit = 55;
const block_t pulse_conveyor = 56;
const block_t plated_conveyor = 57;
const block_t rotary_pump = 58;
const block_t thermal_pump = 59;
const block_t pipeline = 61;
const block_t plated_pipeline = 62;
const block_t liquid_router = 63;
const block_t liquid_tank = 64;
const block_t liquid_junction = 65;
const block_t bridge_conduit = 66;
const block_t combustion_generator = 68;
const block_t thermal_generator = 69;
const block_t steam_generator = 70;
const block_t differential_generator = 71;
const block_t rtg_generator = 72;
const block_t solar_panel = 73;
const block_t large_solar_panel = 74;
const block_t thorium_reactor = 75;
const block_t impact_reactor = 76;
const block_t battery = 77;
const block_t large_battery = 78;
const block_t power_node = 79;
const block_t power_node_large = 80;
const block_t surge_tower = 81;
const block_t diode = 82;
const block_t copper_wall = 83;
const block_t large_copper_wall = 84;
const block_t titanium_wall = 85;
const block_t large_titanium_wall = 86;
const block_t durium_wall = 87;
const block_t large_durium_wall = 88;
const block_t thorium_wall = 89;
const block_t large_thorium_wall = 90;
const block_t phase_wall = 91;
const block_t large_phase_wall = 92;
const block_t surge_wall = 93;
const block_t large_surge_wall = 94;
const block_t door = 95;
const block_t large_door = 96;
const block_t mender = 97;
const block_t mend_projector = 98;
const block_t force_projector = 99;
const block_t overdrive_projector = 100;
const block_t overdrive_dome = 101;
const block_t repair_point = 102;
const block_t repair_turret = 103;
const block_t duo = 104;
const block_t scatter = 105;
const block_t scorch = 106;
const block_t hail = 107;
const block_t arc = 108;
const block_t wave = 109;
const block_t lancer = 110;
const block_t swarmer = 111;
const block_t salvo = 112;
const block_t fuse = 113;
const block_t ripple = 114;
const block_t cyclone = 115;
const block_t foreshadow = 116;
const block_t spectre = 117;
const block_t meltdown = 118;
const block_t segment = 119;
const block_t parallax = 120;
const block_t tsunami = 121;
const block_t dagger_factory = 122;
const block_t mace_factory = 123;
const block_t fortress_factory = 124;
const block_t scepter_factory = 125;
const block_t reign_factory = 126;
const block_t nova_factory = 127;
const block_t pulsar_factory = 128;
const block_t quasar_factory = 129;
const block_t vela_factory = 130;
const block_t corvus_factory = 131;
const block_t crawler_factory = 132;
const block_t atrax_factory = 133;
const block_t spiroct_factory = 134;
const block_t arkyid_factory = 135;
const block_t toxopid_factory = 136;
const block_t silicon_smelter = 137;
const block_t silicon_smelter2 = 138;
const block_t silicon_smelter3 = 139;
const block_t kiln = 140;
const block_t plastanium_compressor = 141;
const block_t phase_weaver = 142;
const block_t surge_smelter = 143;
const block_t cryofluid_mixer = 144;
const block_t pyratite_mixer = 145;
const block_t blast_mixer = 146;
const block_t melter = 147;
const block_t separator = 148;
const block_t disassembler = 149;
const block_t spore_press = 150;
const block_t pulverizer = 151;
const block_t coal_centrifuge = 152;
const block_t multi_press = 153;
const block_t container = 154;
const block_t vault = 155;
const block_t unloader = 159;
const block_t illuminator = 166;
const block_t payload_conveyor = 167;
const block_t payload_router = 168;
const block_t incinerator = 169;
const block_t power_source = 170;
const block_t power_void = 171;
const block_t item_source = 172;
const block_t item_void = 173;
const block_t liquid_source = 174;
const block_t liquid_void = 175;
const block_t payload_source = 176;
const block_t payload_void = 177;
const block_t message = 178;
const block_t switcher = 179;
const block_t micro_processor = 180;
const block_t logic_processor = 181;
const block_t hyper_processor = 182;
const block_t memory_cell = 183;
const block_t memory_bank = 184;
const block_t logic_display = 185;
const block_t large_logic_display = 186;
const block_t oxidis = 187;

const unit_t aegires = 188;
const unit_t alpha = 189;
const unit_t anthicus = 190;
const unit_t antumbra = 191;
const unit_t arkyid = 192;
const unit_t atrax = 193;
const unit_t avert = 194;
const unit_t beta = 195;
const unit_t bryde = 196;
const unit_t cleroi = 197;
const unit_t collaris = 198;
const unit_t conquer = 199;
const unit_t corvus = 200;
const unit_t crawler = 201;
const unit_t cyerce = 202;
const unit_t dagger = 203;
const unit_t disrupt = 204;
const unit_t eclipse = 205;
const unit_t elude = 206;
const unit_t emanate = 207;
const unit_t evoke = 208;
const unit_t flare = 209;
const unit_t fortress = 210;
const unit_t gamma = 211;
const unit_t guardian = 212;
const unit_t horizon = 213;
const unit_t incite = 214;
const unit_t latum = 215;
const unit_t locus = 216;
const unit_t mace = 217;
const unit_t manifold = 218;
const unit_t mega = 219;
const unit_t merui = 220;
const unit_t minke = 221;
const unit_t mono = 222;
const unit_t navanax = 223;
const unit_t nova = 224;
const unit_t obviate = 225;
const unit_t oct = 226;
const unit_t omura = 227;
const unit_t oxynoe = 228;
const unit_t poly = 229;
const unit_t precept = 230;
const unit_t pulsar = 231;
const unit_t quad = 232;
const unit_t quasar = 233;
const unit_t quell = 234;
const unit_t reign = 235;
const unit_t renale = 236;
const unit_t retusa = 237;
const unit_t risso = 238;
const unit_t scepter = 239;
const unit_t sei = 240;
const unit_t spiroct = 241;
const unit_t stell = 242;
const unit_t tecta = 243;
const unit_t toxopid = 244;
const unit_t vanquish = 245;
const unit_t vela = 246;
const unit_t zenith = 247;

/*
Linter-only spellings, so an ordinary C parser / syntax highlighter can read
the source. The Mindustry compiler defines `__MINDUSTRY__` and never sees this
branch; content names come from its built-in tables, not from this header.
*/
#define remote
#define byname
#define byvaluename
#define shared
#define noinit {0}
#define lenof(a) ((int)(sizeof(a) / sizeof((a)[0])))
#define widthof(a) ((int)sizeof(a))
#define slice(a, ...) (a)
#define array(...) {0}

#endif

#include "mindc_min.h"
#endif