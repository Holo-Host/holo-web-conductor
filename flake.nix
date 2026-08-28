{
  description = "Flake for Holochain HTTP Gateway";

  inputs = {
    holonix.url = "github:holochain/holonix?ref=main-0.7";

    nixpkgs.follows = "holonix/nixpkgs";
    flake-parts.follows = "holonix/flake-parts";
    rust-overlay.follows = "holonix/rust-overlay";
  };

  outputs = inputs@{ flake-parts, ... }: flake-parts.lib.mkFlake { inherit inputs; } {
    systems = builtins.attrNames inputs.holonix.devShells;
    perSystem = { inputs', pkgs, system, ... }: {
      _module.args.pkgs = import inputs.nixpkgs {
        inherit system;
        overlays = [ inputs.holonix.inputs.rust-overlay.overlays.default ];
      };

      formatter = pkgs.nixpkgs-fmt;

      devShells =
        let
          rustFromFile = pkgs.rust-bin.fromRustupToolchainFile ./rust-toolchain.toml;
        in
        {
          default = pkgs.mkShell {
            packages = (with inputs'.holonix.packages; [
              holochain
              hc
              bootstrap-srv
            ]) ++ [
              pkgs.perl
              pkgs.go
              pkgs.cmake
              pkgs.nodejs_22  # Node 22 for Playwright ESM support
              rustFromFile
            ];

            LIBCLANG_PATH = "${pkgs.llvmPackages.libclang.lib}/lib";
            RUST_SRC_PATH = pkgs.rustPlatform.rustLibSrc;

            # Playwright validates browser dependencies by running `ldd`, which
            # inside this shell is nix's and resolves against nix store paths --
            # so it reports the host's perfectly good libX11/libstdc++/etc. as
            # "missing" and refuses to launch Firefox. The browsers themselves
            # load the system libraries fine (verified: Firefox launches with
            # this set, and outside the nix shell with no changes at all).
            #
            # Do NOT "fix" this by putting nix libs on LD_LIBRARY_PATH instead:
            # nix's libstdc++ needs a newer GLIBC than the host provides, so the
            # browser then starts and immediately dies, and pointing
            # LD_LIBRARY_PATH at the system libs breaks nix's own node (icu4c).
            # The two stacks cannot be mixed process-wide; the validator is the
            # only thing that was actually broken.
            PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "1";

            shellHook = ''
              export PS1='\[\033[1;34m\][holonix:\w]\$\[\033[0m\] '
            '';
          };
          ci = pkgs.mkShell {
            packages = [
              rustFromFile
            ];
          };
        };
    };
  };
}
