#!/usr/bin/env node
/**
 * Tags the current version on main and pushes the tag. Pushing a v* tag runs
 * .github/workflows/release.yml, which tests, builds and deploys it to the
 * WordPress.org Plugin Directory and GitHub Releases.
 *
 *   npm run release                 tag and push v<version>
 *   npm run release -- --dry-run    run every check, tag and push nothing
 *
 * Bump the version (npm run bump) and write its changelog entry in a pull
 * request first; this only releases what is already on main.
 *
 * The workflow calls it too:
 *
 *   node scripts/release.js --check v1.2.3    the tag matches the plugin files
 *   node scripts/release.js --notes 1.2.3     print that version's changelog
 */

'use strict';

const fs = require( 'fs' );
const path = require( 'path' );
const { execFileSync } = require( 'child_process' );

const ROOT = path.resolve( __dirname, '..' );
const SLUG = 'switchrail-audit';
const BRANCH = 'main';

function fail( message ) {
	console.error( `Error: ${ message }` );
	process.exit( 1 );
}

function read( file ) {
	return fs.readFileSync( path.join( ROOT, file ), 'utf8' );
}

function git( ...args ) {
	return execFileSync( 'git', args, { cwd: ROOT, encoding: 'utf8' } ).trim();
}

/** The changelog entry for a version: the lines under "= x.y.z =". */
function changelog( version ) {
	const lines = read( 'readme.txt' ).split( /\r?\n/ );
	const start = lines.indexOf( `= ${ version } =` );

	if ( start === -1 ) {
		return '';
	}

	const body = [];

	for ( const line of lines.slice( start + 1 ) ) {
		if ( /^==? .* ==?$/.test( line ) ) {
			break;
		}

		body.push( line );
	}

	return body.join( '\n' ).trim();
}

/** Reads the version and stops unless every place that states it agrees. */
function checkedVersion() {
	const plugin = read( `${ SLUG }.php` );
	const found = {
		'plugin header': ( plugin.match( /^\s*\*\s*Version:\s+(\S+)/m ) || [] )[ 1 ],
		SWITCHRAIL_AUDIT_VERSION: ( plugin.match( /define\( 'SWITCHRAIL_AUDIT_VERSION', '([^']+)' \)/ ) || [] )[ 1 ],
		'readme.txt Stable tag': ( read( 'readme.txt' ).match( /^Stable tag:\s+(\S+)/m ) || [] )[ 1 ],
	};
	const version = found[ 'plugin header' ];

	if ( ! /^\d+\.\d+\.\d+$/.test( version || '' ) ) {
		fail( `could not read an x.y.z Version from the ${ SLUG }.php header.` );
	}

	for ( const [ where, value ] of Object.entries( found ) ) {
		if ( value !== version ) {
			fail( `the ${ where } says ${ value || 'nothing' }, but the plugin header says ${ version }.` );
		}
	}

	if ( ! changelog( version ) ) {
		fail( `readme.txt has no "= ${ version } =" changelog entry.` );
	}

	return version;
}

async function release( dryRun ) {
	const version = checkedVersion();
	const tag = `v${ version }`;

	if ( git( 'rev-parse', '--abbrev-ref', 'HEAD' ) !== BRANCH ) {
		fail( `releases are made from ${ BRANCH }. Run: git checkout ${ BRANCH } && git pull` );
	}

	if ( git( 'status', '--porcelain', '--untracked-files=no' ) ) {
		fail( 'tracked files have uncommitted changes. Commit or stash them first.' );
	}

	git( 'fetch', '--quiet', '--tags', 'origin', BRANCH );

	if ( git( 'rev-parse', 'HEAD' ) !== git( 'rev-parse', `origin/${ BRANCH }` ) ) {
		fail( `your ${ BRANCH } is not the same as origin/${ BRANCH }. Run: git pull` );
	}

	if ( git( 'tag', '--list', tag ) ) {
		fail( `${ tag } already exists. Bump the version first: npm run bump -- patch` );
	}

	const svnTag = `https://plugins.svn.wordpress.org/${ SLUG }/tags/${ version }/`;
	const response = await fetch( svnTag, { method: 'HEAD' } ).catch( () => null );

	if ( ! response ) {
		fail( `could not reach ${ svnTag } to check it is not released yet.` );
	}

	if ( response.ok ) {
		fail( `${ version } is already on WordPress.org. Bump the version first: npm run bump -- patch` );
	}

	if ( dryRun ) {
		console.log( `Dry run: every check passed. Would tag ${ BRANCH } as ${ tag } and push it.` );
		return;
	}

	execFileSync( 'git', [ 'tag', '--annotate', tag, '--message', `Release ${ version }` ], { cwd: ROOT, stdio: 'inherit' } );
	execFileSync( 'git', [ 'push', 'origin', tag ], { cwd: ROOT, stdio: 'inherit' } );

	const repo = git( 'remote', 'get-url', 'origin' )
		.replace( /^git@github\.com:/, 'https://github.com/' )
		.replace( /\.git$/, '' );

	console.log( `\nPushed ${ tag }. Watch the release: ${ repo }/actions/workflows/release.yml` );
}

const [ option, value ] = process.argv.slice( 2 );

if ( option === '--check' ) {
	const version = checkedVersion();

	if ( value !== `v${ version }` ) {
		fail( `the tag is ${ value }, but the plugin files say ${ version } (expected v${ version }).` );
	}

	console.log( `${ value } matches the plugin files.` );
} else if ( option === '--notes' ) {
	console.log( changelog( value ) || fail( `readme.txt has no "= ${ value } =" changelog entry.` ) );
} else if ( option === undefined || option === '--dry-run' ) {
	release( option === '--dry-run' );
} else {
	fail( `unknown option "${ option }". Use --dry-run, or nothing.` );
}
