/**
 * Chrome Extension Data Extractor - Final Version
 * Correctly parses Chrome Web Store API responses
 */

const axios = require('axios');
const fs = require('fs');

// Parse the special Google batch response format
function parseGoogleBatchResponse(rawResponse) {
    try {
        let text = rawResponse;

        // Remove XSS protection prefix
        if (text.startsWith(")]}'")) {
            text = text.substring(4);
        }

        const lines = text.trim().split('\n');

        for (const line of lines) {
            const trimmed = line.trim();
            if (trimmed.startsWith('[[') && trimmed.includes('wrb.fr')) {
                try {
                    // Parse outer structure: [[["wrb.fr","xY2Ddd","<json>",null,"generic"]]]
                    const outer = JSON.parse(trimmed);
                    if (outer[0] && outer[0][2]) {
                        // Parse inner JSON string which contains the extension data
                        // The result is an array where the first element is the main extension data
                        return JSON.parse(outer[0][2]);
                    }
                } catch (e) {
                    continue;
                }
            }
        }
        return null;
    } catch (error) {
        console.error('Parse error:', error.message);
        return null;
    }
}

// Safe accessors
function str(v) { return typeof v === 'string' ? v : null; }
function num(v) { return typeof v === 'number' ? v : null; }

function timestamp(ts) {
    if (!Array.isArray(ts) || ts.length < 1) return null;
    try {
        const d = new Date(ts[0] * 1000);
        return isNaN(d.getTime()) ? null : d;
    } catch (e) {
        return null;
    }
}

// Parse manifest JSON
function parseManifest(s) {
    if (typeof s !== 'string') return null;
    try {
        const m = JSON.parse(s);
        return {
            name: m.name || null,
            shortName: m.short_name || null,
            version: m.version || null,
            manifestVersion: m.manifest_version || null,
            description: m.description || null,
            permissions: m.permissions || [],
            optionalPermissions: m.optional_permissions || [],
            hostPermissions: m.host_permissions || []
        };
    } catch (e) {
        return null;
    }
}

// Parse media array
function parseMedia(arr) {
    if (!Array.isArray(arr)) return [];
    return arr.map(m => {
        if (!Array.isArray(m)) return null;
        return {
            type: m[0] === 1 ? 'image' : m[0] === 2 ? 'video' : 'unknown',
            url: m[1] || null
        };
    }).filter(Boolean);
}

// Parse publisher array
function parsePublisher(arr) {
    if (!Array.isArray(arr)) return null;
    return {
        email: arr[0] || null,
        verified: arr[4] === true,
        displayName: arr[5] || null,
        publisherId: arr[10] || null
    };
}

// Parse related extensions
function parseRelatedExtensions(arr) {
    if (!Array.isArray(arr)) return [];
    return arr.slice(0, 10).map(e => {
        if (!Array.isArray(e)) return null;
        return {
            id: e[0] || null,
            name: e[2] || null,
            rating: num(e[3]),
            ratingCount: num(e[4]),
            description: e[6] || null,
            userCount: num(e[13])
        };
    }).filter(Boolean);
}

// Extract extension data - NOW CORRECTLY ACCESSING raw[0] FOR MAIN DATA
function extractExtensionInfo(raw) {
    if (!Array.isArray(raw)) {
        console.log('Raw data is not an array');
        return null;
    }

    // The response structure is:
    // raw = [extensionDataArray, ...otherData]
    // extensionDataArray[0] = ID
    // extensionDataArray[1] = Icon URL
    // extensionDataArray[2] = Name
    // etc.

    // Get the main extension data array (first element of raw)
    const data = raw[0];

    if (!Array.isArray(data)) {
        console.log('Extension data is not an array');
        return null;
    }

    // Extension data array indices (based on analysis):
    // [0] = ID (32-char string)
    // [1] = Icon URL
    // [2] = Name
    // [3] = Rating (float)
    // [4] = Rating count (int)
    // [5] = Small icon URL
    // [6] = Short description
    // [7] = Homepage URL
    // [8] = unknown
    // [9] = Featured flag
    // [10] = Category array [path, null, id]
    // [11] = unknown (1)
    // [12] = unknown (true)  
    // [13] = User count
    // [14] = Has featured badge
    // [15] = Promo icon URL
    // [16] = Last updated timestamp [seconds, nanos]
    // [17] = Manifest JSON string
    // [18] = Title (same as name)

    // Look for additional nested data in outer raw array
    let media = [];
    let fullDescription = null;
    let publisher = null;
    let version = null;
    let size = null;
    let languages = [];
    let related = [];
    let supportUrl = null;
    let privacyUrl = null;

    // Search raw array (not data array) for additional info
    for (let i = 1; i < raw.length && i < 60; i++) {
        const val = raw[i];

        // Media array (screenshots)
        if (media.length === 0 && Array.isArray(val) && val.length > 0 && Array.isArray(val[0]) && (val[0][0] === 1 || val[0][0] === 2)) {
            media = parseMedia(val);
        }

        // Full description (long string)
        if (!fullDescription && typeof val === 'string' && val.length > 500) {
            fullDescription = val;
        }

        // Publisher array
        if (!publisher && Array.isArray(val) && val.length > 5 && typeof val[0] === 'string' && val[0].includes('@')) {
            publisher = parsePublisher(val);
        }

        // Version string
        if (!version && typeof val === 'string' && /^\d+\.\d+(\.\d+)?$/.test(val)) {
            version = val;
        }

        // Size string
        if (!size && typeof val === 'string' && /^\d+(\.\d+)?[KMG]iB$/.test(val)) {
            size = val;
        }

        // Languages array
        if (languages.length === 0 && Array.isArray(val) && val.length > 0 && typeof val[0] === 'string' && val[0].includes('English')) {
            languages = val;
        }

        // Related extensions array
        if (related.length === 0 && Array.isArray(val) && val.length > 0 && Array.isArray(val[0]) && val[0].length > 10) {
            const first = val[0];
            if (typeof first[0] === 'string' && /^[a-z]{32}$/.test(first[0])) {
                related = parseRelatedExtensions(val);
            }
        }

        // Support URL
        if (!supportUrl && typeof val === 'string' && val.includes('github.com') && val.includes('issues')) {
            supportUrl = val;
        }

        // Privacy policy URL
        if (!privacyUrl && typeof val === 'string' && val.toLowerCase().includes('privacy')) {
            privacyUrl = val;
        }
    }

    // Build result from main data array
    // CORRECTED INDICES based on raw_response.json analysis:
    // [0]=ID, [1]=iconUrl, [2]=name, [3]=rating, [4]=ratingCount
    // [5]=smallIconUrl, [6]=shortDesc, [7]=homepageUrl (null for this ext)
    // [11]=category array, [14]=userCount, [16]=largeIconUrl
    // [17]=lastUpdated timestamp, [18]=manifest JSON, [19]=title
    const ext = {
        id: str(data[0]),
        iconUrl: str(data[1]),
        name: str(data[2]),
        rating: num(data[3]),
        ratingCount: num(data[4]),
        smallIconUrl: str(data[5]),
        shortDescription: str(data[6]),
        homepageUrl: str(data[7]),
        isFeatured: data[9] === true,
        category: Array.isArray(data[11]) ? { path: str(data[11][0]), id: data[11][2] || null } : null,
        userCount: num(data[14]),
        largeIconUrl: str(data[16]),
        lastUpdated: timestamp(data[17]),
        manifest: parseManifest(data[18]),
        title: str(data[19]) || str(data[2]),

        // From outer array search
        media: media,
        fullDescription: fullDescription,
        publisher: publisher,
        version: version,
        size: size,
        languages: languages,
        relatedExtensions: related,
        supportUrl: supportUrl,
        privacyPolicyUrl: privacyUrl
    };

    return ext;
}

// Fetch data from Chrome Web Store
async function fetchExtensionData(extId) {
    const baseUrl = 'https://chromewebstore.google.com/_/ChromeWebStoreConsumerFeUi/data/batchexecute';

    const params = new URLSearchParams({
        'rpcids': 'xY2Ddd',
        'source-path': '/category/extensions',
        'f.sid': String(-Math.floor(Math.random() * 1e16)),
        'bl': 'boq_chrome-webstore-consumerfe-ui_20260204.07_p0',
        'hl': 'en-US',
        'soc-app': '1',
        'soc-platform': '1',
        'soc-device': '1',
        '_reqid': String(Math.floor(Math.random() * 1e6)),
        'rt': 'c'
    });

    const body = `f.req=${encodeURIComponent(`[[["xY2Ddd","[\\"${extId}\\"]",null,"generic"]]]`)}&`;

    const headers = {
        'accept': '*/*',
        'accept-language': 'en-US,en;q=0.9',
        'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'origin': 'https://chromewebstore.google.com',
        'referer': 'https://chromewebstore.google.com/',
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36',
        'x-same-domain': '1'
    };

    try {
        const resp = await axios.post(`${baseUrl}?${params.toString()}`, body, { headers });
        const raw = parseGoogleBatchResponse(resp.data);

        if (!raw) {
            console.log('Could not parse response');
            return null;
        }

        return extractExtensionInfo(raw);
    } catch (err) {
        console.error('Fetch error:', err.message);
        return null;
    }
}

// Get tracking data
function getTrackData(ext) {
    if (!ext) return null;
    return {
        id: ext.id,
        name: ext.name,
        version: ext.version || (ext.manifest ? ext.manifest.version : null),
        rating: ext.rating,
        ratingCount: ext.ratingCount,
        userCount: ext.userCount,
        lastUpdated: ext.lastUpdated ? ext.lastUpdated.toISOString() : null,
        permissions: ext.manifest ? ext.manifest.permissions : [],
        category: ext.category ? ext.category.path : null,
        publisher: ext.publisher ? ext.publisher.displayName : null,
        size: ext.size,
        scrapedAt: new Date().toISOString()
    };
}

// Print details to console
function printDetails(ext) {
    if (!ext) {
        console.log('No data found');
        return;
    }

    console.log('\n========================================');
    console.log('  CHROME EXTENSION TRACKER');
    console.log('========================================\n');

    console.log('BASIC INFO');
    console.log('----------------------------------------');
    console.log('  ID:       ' + (ext.id || 'N/A'));
    console.log('  Name:     ' + (ext.name || 'N/A'));
    console.log('  Version:  ' + (ext.version || (ext.manifest && ext.manifest.version) || 'N/A'));
    console.log('  Size:     ' + (ext.size || 'N/A'));

    console.log('\nRATINGS');
    console.log('----------------------------------------');
    console.log('  Rating:   ' + (ext.rating ? ext.rating.toFixed(2) + ' / 5' : 'N/A'));
    console.log('  Reviews:  ' + (ext.ratingCount || 'N/A'));
    console.log('  Users:    ' + (ext.userCount ? ext.userCount.toLocaleString() + '+' : 'N/A'));

    console.log('\nDESCRIPTION');
    console.log('----------------------------------------');
    var desc = ext.shortDescription || 'N/A';
    console.log('  ' + (desc.length > 100 ? desc.substring(0, 100) + '...' : desc));

    console.log('\nPUBLISHER');
    console.log('----------------------------------------');
    if (ext.publisher) {
        console.log('  Name:     ' + (ext.publisher.displayName || 'N/A'));
        console.log('  Email:    ' + (ext.publisher.email || 'N/A'));
        console.log('  Verified: ' + (ext.publisher.verified ? 'Yes' : 'No'));
    } else {
        console.log('  N/A');
    }

    console.log('\nCATEGORY: ' + (ext.category ? ext.category.path : 'N/A'));

    console.log('\nPERMISSIONS');
    console.log('----------------------------------------');
    var perms = ext.manifest ? ext.manifest.permissions : [];
    if (perms.length > 0) {
        perms.forEach(function (p) { console.log('  - ' + p); });
    } else {
        console.log('  None');
    }

    console.log('\nLAST UPDATED: ' + (ext.lastUpdated ? ext.lastUpdated.toLocaleDateString() : 'N/A'));

    console.log('\nURLs');
    console.log('----------------------------------------');
    console.log('  Homepage: ' + (ext.homepageUrl || 'N/A'));
    console.log('  Support:  ' + (ext.supportUrl || 'N/A'));
    console.log('  Privacy:  ' + (ext.privacyPolicyUrl || 'N/A'));

    console.log('\nMEDIA: ' + ext.media.length + ' items');

    console.log('\nRELATED: ' + ext.relatedExtensions.length + ' extensions');
    if (ext.relatedExtensions.length > 0) {
        ext.relatedExtensions.slice(0, 3).forEach(function (r) {
            console.log('  - ' + r.name + ' (' + (r.rating ? r.rating.toFixed(1) : 'N/A') + ' stars)');
        });
    }

    console.log('\n========================================\n');
}

// Main function
async function main() {
    var extId = null;
    var saveJson = false;
    var saveTrack = false;

    for (var i = 2; i < process.argv.length; i++) {
        var arg = process.argv[i];
        if (arg === '--json') saveJson = true;
        else if (arg === '--track') saveTrack = true;
        else if (!arg.startsWith('--')) extId = arg;
    }

    if (!extId) extId = 'bkpenclhmiealbebdopglffmfdiilejc';

    console.log('Fetching: ' + extId);

    var data = await fetchExtensionData(extId);

    if (data) {
        printDetails(data);

        if (saveJson) {
            fs.writeFileSync('extension_' + extId + '.json', JSON.stringify(data, null, 2));
            console.log('Saved: extension_' + extId + '.json');
        }

        if (saveTrack) {
            var track = getTrackData(data);
            fs.writeFileSync('track_' + extId + '.json', JSON.stringify(track, null, 2));
            console.log('Saved: track_' + extId + '.json');
        }
    } else {
        console.log('Failed to get data');
    }
}

module.exports = {
    fetchExtensionData,
    parseGoogleBatchResponse,
    extractExtensionInfo,
    getTrackData,
    printDetails
};

if (require.main === module) {
    main();
}
