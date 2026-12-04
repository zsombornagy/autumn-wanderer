// Shared between Swift (bridging header) and Metal (prepended at runtime).
#ifndef SHADER_TYPES_H
#define SHADER_TYPES_H
#ifdef __METAL_VERSION__
  #define F2 float2
  #define F4 float4
  #define M4 float4x4
  #define U4 uint4
#else
  #include <simd/simd.h>
  #define F2 simd_float2
  #define F4 simd_float4
  #define M4 simd_float4x4
  #define U4 simd_uint4
#endif

#define WORLD_SIZE 4096.0f
#define HEIGHT_RES 2048
#define WATER_LEVEL 0.0f
#define MAX_LIGHTS 16
#define MAX_BONES 24
#define MAX_STEPS 48
#define FROXEL_W 160
#define FROXEL_H 96
#define FROXEL_D 64
#define FROXEL_FAR 420.0f

typedef struct {
    M4 viewProj;          // jittered
    M4 viewProjNJ;        // without jitter
    M4 prevViewProjNJ;
    M4 invViewProj;       // inverse of jittered
    M4 view;
    M4 cascadeVP[4];
    F4 cascadeSplit;      // far distance of every cascade
    F4 cascadeTexel;      // world size of one shadow texel
    F4 camPos;            // w = time
    F4 prevCamPos;        // w = previous time
    F4 camRight;          // xyz scaled by tan(fovx/2)
    F4 camUp;             // xyz scaled by tan(fovy/2)
    F4 camFwd;
    F4 sunDir;            // xyz towards the sun
    F4 sunColor;          // radiance at ground level
    F4 jitter;            // xy: ndc jitter
    F4 renderSize;        // w h 1/w 1/h
    F4 outSize;
    F4 wind;              // xy dir, z strength
    F4 player;            // xyz, w radius
    F4 prevPlayer;
    F4 params;            // x frame index, y near, z exposure compensation, w dt
    F4 post;              // x focus distance, y dof strength, z fog density, w debug view
    F4 lightPos[MAX_LIGHTS];   // w radius
    F4 lightCol[MAX_LIGHTS];
    U4 counts;            // x lights, y footprints, z lightning is the key light
    F4 skySun;            // the real sun direction (sunDir is the key light: sun, moon or lightning). w night 0..1
    F4 moon;              // moon radiance above the atmosphere, w emissive scale
    F4 weather;           // x rain, y snowfall, z snow on the ground, w wetness
    F4 weather2;          // x overcast, y leaf drift scale
    F4 rainOff;           // integrated drop movement, so changing the wind never makes particles jump
    F4 snowOff;
    F4 leafOff;           // xy now, zw previous frame
    F4 flash;             // lightning: direction to the bolt, w brightness
    F4 flashCol;
    F4 steps[MAX_STEPS];  // footprints: xyz, w heading (negative scale marks the left foot)
} Frame;

typedef struct { float px,py,pz, nx,ny,nz, u,v; unsigned color; unsigned mat; } MeshVertex;
typedef struct { float px,py,pz, nx,ny,nz, u,v; unsigned color; unsigned mat; unsigned bones; unsigned weights; } SkinVertex;
typedef struct { F4 posScale; F4 quat; F4 tint; } Instance;      // tint.w: phase / lod fade
typedef struct { F4 origin; } TerrainNode;                        // xy min corner, z size, w lod range
typedef struct { F4 a; F4 b; } GrassBlade;                        // a: xyz root, w packed facing/height; b: see grass.metal
typedef struct { F4 grid; F4 range; U4 ids; } GrassRing;
typedef struct { F4 a; F4 b; } BoltSeg;                          // xyz + width, xyz + brightness
typedef struct { F4 planes[6]; } Frustum;
typedef struct { M4 bones[MAX_BONES]; M4 prevBones[MAX_BONES]; } Skin;

// Material layers of the procedural texture arrays
#define MAT_SOIL 0
#define MAT_PATH 1
#define MAT_ROCK 2
#define MAT_SNOW 3
#define MAT_PEBBLE 4
#define MAT_BARK 5
#define MAT_WOOD 6
#define MAT_TILE 7
#define MAT_CLOTH 8
#define MAT_MASONRY 9
#define MAT_MOSS 10
#define MAT_STRAW 11
#define MAT_COUNT 12
// flags stored above the layer index
#define MATF_TRIPLANAR 0x100
#define MATF_MOSSY     0x200
#define MATF_EMISSIVE  0x400
#define MATF_METAL     0x800
#define MATF_SKIN      0x1000
#endif
