<?php
declare(strict_types=1);
require dirname(__DIR__).'/src/bootstrap.php';
nt_headers();
readfile(__DIR__.'/gate.html');
